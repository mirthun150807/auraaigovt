import express from "express";
import path from "path";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI, Type } from "@google/genai";
import dotenv from "dotenv";

dotenv.config();

const app = express();
app.use(express.json({ limit: "10mb" }));
const PORT = 3000;

// Initialize Gemini client lazily/safely
let ai: GoogleGenAI | null = null;
const apiKey = process.env.GEMINI_API_KEY;

if (apiKey && apiKey !== "MY_GEMINI_API_KEY") {
  try {
    ai = new GoogleGenAI({
      apiKey: apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        }
      }
    });
    console.log("Gemini SDK successfully initialized.");
  } catch (error) {
    console.error("Failed to initialize Gemini SDK:", error);
  }
} else {
  console.log("No GEMINI_API_KEY set. Server will operate in demo fallback mode.");
}

// Helper to handle prompt with fallback
async function generateGeminiContent(prompt: string, schema: any, systemInstruction?: string) {
  if (!ai) {
    throw new Error("GEMINI_NOT_CONFIGURED");
  }

  try {
    const response = await ai.models.generateContent({
      model: "gemini-3.5-flash",
      contents: prompt,
      config: {
        systemInstruction,
        responseMimeType: "application/json",
        responseSchema: schema,
        temperature: 0.2,
      },
    });

    if (!response.text) {
      throw new Error("No response text from Gemini");
    }

    return JSON.parse(response.text.trim());
  } catch (error) {
    console.error("Gemini API invocation error:", error);
    throw error;
  }
}

// ----------------------------------------------------
// API 1: AI Gov Companion (Chat with Suggested Questions)
// ----------------------------------------------------
app.post("/api/chat", async (req, res) => {
  const { message, history = [], language = "English" } = req.body;

  const chatSchema = {
    type: Type.OBJECT,
    properties: {
      answer: { type: Type.STRING, description: "Detailed simple answer with markdown headers, lists, and bold text." },
      suggestedFollowUps: { 
        type: Type.ARRAY, 
        items: { type: Type.STRING }, 
        description: "3 highly relevant next questions the citizen would ask." 
      },
      department: { type: Type.STRING, description: "Relevant government department (e.g. Finance, Education, Municipal Corporation)." },
      languageCode: { type: Type.STRING, description: "Language code used in the response." }
    },
    required: ["answer", "suggestedFollowUps", "languageCode"]
  };

  const systemInstruction = `You are AURA (AI Unified Resource & Assistant), a premier AI Civic Companion for citizens. 
Your goal is to answer complex policy, legal, order, or general government questions in very clear, readable, reassuring language.
Explain terms simply (Bureaucracy Simplifier). Speak with warmth and high clarity. Translate technical terms to everyday descriptions.
Respond strictly in ${language} or a natural blend if regional dialects are requested. Use clean formatting with bullet points and bolding.`;

  // Build simple prompt context from history
  const contextString = history
    .slice(-6)
    .map((h: any) => `${h.sender === 'user' ? 'Citizen' : 'AURA'}: ${h.text}`)
    .join("\n");
  const fullPrompt = `${contextString}\nCitizen: ${message}\nAnswer as AURA:`;

  try {
    if (!ai) {
      // Return simulated demo data
      return res.json({
        answer: `### Welcome to AURA Companion (Demo Mode)

Your inquiry: **"${message}"**

Since your workspace is running without a configured **GEMINI_API_KEY** in the secrets panel, I am answering in high-fidelity simulation mode. If you configure your API key, I will pull real-time policies!

Here are some helpful details regarding general civic services:
1. **Aadhaar/PAN Update**: Usually processed in 5-7 working days. You can initiate this in the *Document Analyzer* tab.
2. **Citizen Schemes**: The central government provides scholarships for students, subsidies for rural agriculture, and pensions. Fill in your details in the *Scheme Engine* to see custom matches.
3. **Public Complaints**: Submit visual civic reports in the *Complaint Portal*. We process waterlogging, potholes, and garbage issues.

Let me know how I can guide you further!`,
        suggestedFollowUps: [
          "How do I update my address on my Aadhaar?",
          "What farming subsidies are active right now?",
          "How can I trace a reported pothole?"
        ],
        department: "General Administration",
        languageCode: "en"
      });
    }

    const result = await generateGeminiContent(fullPrompt, chatSchema, systemInstruction);
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Failed to generate chat response" });
  }
});

// ----------------------------------------------------
// API 2: Scheme Recommendation Engine
// ----------------------------------------------------
app.post("/api/schemes", async (req, res) => {
  const { profile } = req.body;

  const schemeSchema = {
    type: Type.OBJECT,
    properties: {
      schemes: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            name: { type: Type.STRING },
            category: { type: Type.STRING },
            description: { type: Type.STRING },
            benefits: { type: Type.STRING },
            eligibilityScore: { type: Type.INTEGER, description: "Percentage score (0-100) representing how well the profile meets requirements." },
            eligibilityReason: { type: Type.STRING, description: "Brief plain explanation of why this score was calculated." },
            missingRequirements: { type: Type.ARRAY, items: { type: Type.STRING } },
            approvalProbability: { type: Type.INTEGER, description: "Estimated approval probability (0-100) based on occupation/income." },
            estimatedProcessingTime: { type: Type.STRING },
            applicationSteps: { type: Type.ARRAY, items: { type: Type.STRING } }
          },
          required: ["name", "category", "description", "benefits", "eligibilityScore", "eligibilityReason", "missingRequirements", "approvalProbability", "estimatedProcessingTime", "applicationSteps"]
        }
      }
    },
    required: ["schemes"]
  };

  const systemInstruction = `You are AURA's Intelligent Welfare Scheme Recommendation Engine. 
You analyze a citizen's profile and recommend central or state schemes (such as PM-KISAN, National Pension Scheme, Mudra Loan, Post-Matric Scholarships, Startup India, housing, or disability aids).
Calculate an explicit Eligibility Score (0-100) based on matches of age, income, and educational benchmarks.
Highlight key missing documents or eligibility parameters in missingRequirements. 
Estimate practical processing timelines and outline clear, numbered application steps.`;

  const profilePrompt = `Analyze this citizen profile and recommend exactly 3-4 suitable schemes (real or highly realistic public governance schemes):
- Age: ${profile.age} years
- Annual Income: ₹${profile.income} INR
- Location: ${profile.location}
- Education: ${profile.education}
- Occupation: ${profile.occupation}
- Disabled Status: ${profile.disability ? "Yes (Persons with Disabilities)" : "No"}
- Family Details / Context: ${profile.familyDetails || "None provided"}
  
Provide recommendations in strict JSON format matching the schema.`;

  try {
    if (!ai) {
      // Demo Fallback Data based on profile
      const demoSchemes = [];
      if (profile.income < 300000) {
        demoSchemes.push({
          name: "Pradhan Mantri Garib Kalyan Yojana (PMGKY)",
          category: "Food Security & Livelihood",
          description: "Provides free food grains, grain subsidies, and direct livelihood support to low-income households.",
          benefits: "5kg wheat/rice per person per month, free pulses, and support funds.",
          eligibilityScore: 95,
          eligibilityReason: "Your income is below the ₹3,00,000 threshold, placing you in the high-priority assistance tier.",
          missingRequirements: ["Valid Income Certificate", "BPL Ration Card"],
          approvalProbability: 92,
          estimatedProcessingTime: "10-15 Days",
          applicationSteps: [
            "Submit your BPL Ration card details at the local civil supplies portal.",
            "Complete bio-verification at your neighborhood ration distribution office.",
            "Collect your monthly foodgrains and benefits."
          ]
        });
      }

      if (profile.age >= 60) {
        demoSchemes.push({
          name: "Indira Gandhi National Old Age Pension Scheme (IGNOAPS)",
          category: "Social Security & Pension",
          description: "Monthly pension program for senior citizens belonging to low-income thresholds.",
          benefits: "₹600 - ₹1000 direct benefit transfers monthly to your linked bank account.",
          eligibilityScore: 100,
          eligibilityReason: "You satisfy the senior citizen criteria (60+ years old) and fall within eligible income brackets.",
          missingRequirements: ["Age verification proof", "Active Bank Passbook photocopy"],
          approvalProbability: 88,
          estimatedProcessingTime: "25 Days",
          applicationSteps: [
            "Download Form 4B from the Social Welfare web portal.",
            "Attach Aadhaar Card as age verification along with your bank bank statement.",
            "Submit to the Block Development Officer for verification."
          ]
        });
      } else if (profile.education.toLowerCase().includes("student") || profile.occupation.toLowerCase().includes("student") || profile.age < 25) {
        demoSchemes.push({
          name: "Post-Matric Scholarship Scheme",
          category: "Education support",
          description: "Financial assistance program supporting students from lower income brackets for pursuing higher studies.",
          benefits: "100% tuition reimbursement and a monthly study allowance of up to ₹1,200.",
          eligibilityScore: 90,
          eligibilityReason: "You match the age criteria for pursuing higher education and satisfy the income boundaries.",
          missingRequirements: ["College Admission Letter", "Previous Year Marksheet", "Caste Certificate (if applicable)"],
          approvalProbability: 85,
          estimatedProcessingTime: "3-4 Weeks",
          applicationSteps: [
            "Register on the National Scholarship Portal (NSP).",
            "Fill in academic records and upload fee structure document.",
            "Get documents verified by your College Registrar online."
          ]
        });
      }

      // Add general scheme
      demoSchemes.push({
        name: "National Health Protection Scheme (Ayushman Bharat)",
        category: "Healthcare",
        description: "The world's largest government-funded healthcare program offering secondary and tertiary hospitalization cover.",
        benefits: "Cashless health coverage of up to ₹5,00,000 per family per year at empaneled hospitals.",
        eligibilityScore: 85,
        eligibilityReason: "Satisfies general family threshold parameters and covers standard civic vulnerabilities.",
        missingRequirements: ["Aadhaar Card copy", "Family declaration form"],
        approvalProbability: 95,
        estimatedProcessingTime: "Instant (Once registered)",
        applicationSteps: [
          "Check name in the SECC database via your registered mobile number.",
          "Visit the nearest PMJAY kiosk or common service center.",
          "Get your Golden Ayushman Card printed for instant cashless admissions."
        ]
      });

      return res.json({ schemes: demoSchemes });
    }

    const result = await generateGeminiContent(profilePrompt, schemeSchema, systemInstruction);
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Failed to recommend schemes" });
  }
});

// ----------------------------------------------------
// API 3: Document Analyzer (Completeness Check / OCR)
// ----------------------------------------------------
app.post("/api/analyze-doc", async (req, res) => {
  const { docName, docText, imageBase64 } = req.body;

  const docSchema = {
    type: Type.OBJECT,
    properties: {
      documentType: { type: Type.STRING },
      documentId: { type: Type.STRING, description: "Extracted masked ID, e.g. XXXX-XXXX-1234" },
      holderName: { type: Type.STRING, description: "Extracted full name of the document holder." },
      isExpired: { type: Type.BOOLEAN },
      expiryDate: { type: Type.STRING, description: "Expiry date or 'N/A' if permanent." },
      completenessScore: { type: Type.INTEGER, description: "0-100 score indicating if crucial fields are readable and present." },
      detectedIssues: { type: Type.ARRAY, items: { type: Type.STRING }, description: "Missing, blurred, or expired attributes." },
      validityStatus: { type: Type.STRING, description: "One of: Valid, Expired, Missing Fields, Flagged" },
      summary: { type: Type.STRING, description: "Brief 1-sentence summary of what this document represents." },
      nextActions: { type: Type.ARRAY, items: { type: Type.STRING }, description: "Suggested steps, renewals, or next submissions." }
    },
    required: ["documentType", "documentId", "holderName", "isExpired", "expiryDate", "completenessScore", "detectedIssues", "validityStatus", "summary", "nextActions"]
  };

  const systemInstruction = `You are AURA's OCR & Smart Document Completeness Checker. 
You parse document texts (and optional image files) to verify if the certificate is complete, matching name fields, validity, and identification numbers.
Mask sensitive identification parts for safety. 
If text looks mock or sparse, calculate issues appropriately. Do not crash, keep your output highly reliable and structured.`;

  try {
    if (!ai) {
      // Return simulated document parsing based on docName
      const mockName = docName || "Aadhaar Card";
      let holder = "Rahul S. Sharma";
      let docId = "XXXX-XXXX-9842";
      let summaryText = "Permanent Government of India Identity Document.";
      
      if (mockName.toLowerCase().includes("pan")) {
        holder = "RAHUL SHARMA";
        docId = "ABCDE1234F";
        summaryText = "Income Tax Department Permanent Account Number Card.";
      } else if (mockName.toLowerCase().includes("income")) {
        holder = "Rahul S. Sharma";
        docId = "INC/2026/78542";
        summaryText = "State Revenue Department Income Verification Certificate.";
      }

      return res.json({
        documentType: mockName,
        documentId: docId,
        holderName: holder,
        isExpired: false,
        expiryDate: "Permanent (No Expiry)",
        completenessScore: 92,
        detectedIssues: ["Address verification stamp is slightly faded but legible."],
        validityStatus: "Valid",
        summary: summaryText,
        nextActions: [
          "Link this Aadhaar with your PAN card if not already completed.",
          "Keep high-resolution backup inside your digital civic locker."
        ]
      });
    }

    let contents: any = `Analyze the document details for: ${docName}. Content/Transcript: ${docText || "No textual transcript provided."}`;
    
    // Support image analysis if base64 exists
    if (imageBase64) {
      const mime = imageBase64.split(";")[0].split(":")[1] || "image/png";
      const base64Data = imageBase64.split(",")[1] || imageBase64;
      contents = {
        parts: [
          { inlineData: { mimeType: mime, data: base64Data } },
          { text: `Perform OCR and analyze this uploaded document (${docName}). Match credentials and analyze issues, formatting, and completeness.` }
        ]
      };
    }

    const result = await ai.models.generateContent({
      model: "gemini-3.5-flash",
      contents,
      config: {
        systemInstruction,
        responseMimeType: "application/json",
        responseSchema: docSchema,
        temperature: 0.1,
      }
    });

    if (!result.text) {
      throw new Error("No response text from Gemini");
    }

    res.json(JSON.parse(result.text.trim()));
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Failed to analyze document" });
  }
});

// ----------------------------------------------------
// API 4: Complaint Assistant & Civic Vision Classifier
// ----------------------------------------------------
app.post("/api/complaint", async (req, res) => {
  const { description, location, imageBase64 } = req.body;

  const complaintSchema = {
    type: Type.OBJECT,
    properties: {
      category: { type: Type.STRING, description: "Waste Management, Road Maintenance, Water Supply, Electrical/Power, Traffic, Safety, or Drains." },
      department: { type: Type.STRING, description: "Specific municipal body or department to route to." },
      urgency: { type: Type.STRING, description: "Low, Medium, High, or Critical." },
      severityScore: { type: Type.INTEGER, description: "Score out of 100 on severity." },
      formalComplaintText: { type: Type.STRING, description: "Elegantly formatted, formal complaint letter or statement ready for the agency." },
      estimatedResolutionTime: { type: Type.STRING, description: "E.g. 48 Hours, 5 Days." },
      keyIdentifiedIssues: { type: Type.ARRAY, items: { type: Type.STRING } },
      predictiveInsight: { type: Type.STRING, description: "Predictive civic risk statement based on history (e.g. 'Highly susceptible to monsoon logging')." }
    },
    required: ["category", "department", "urgency", "severityScore", "formalComplaintText", "estimatedResolutionTime", "keyIdentifiedIssues", "predictiveInsight"]
  };

  const systemInstruction = `You are AURA's Civic Vision & Complaint Assistant. 
You identify the civic grievance (e.g., road damage, illegal dumping, faulty streetlight, waterlog, drainage issues) from text or visual inputs.
Generate a professional, high-standard official complaint ticket description. Assign a logical urgency and severity score.
Provide a smart predictive insight based on environmental details (e.g. predicting if the pothole might worsen with coming rain, or trash attracting disease).`;

  try {
    if (!ai) {
      // Simulate response for complaint
      const hasPothole = description.toLowerCase().includes("pothole") || description.toLowerCase().includes("road") || description.toLowerCase().includes("broken");
      const hasGarbage = description.toLowerCase().includes("garbage") || description.toLowerCase().includes("dump") || description.toLowerCase().includes("trash") || description.toLowerCase().includes("waste");
      
      let category = "Civic Infrastructure";
      let department = "Municipal Works Department";
      let urgency = "Medium";
      let severity = 65;
      let time = "3 Working Days";
      let issues = ["Damaged civic surface", "Minor safety hazard"];
      let insight = "Based on local road density, this defect is likely to expand by 40% if high-weight cargo vehicles pass during overnight commutes.";

      if (hasPothole) {
        category = "Road Maintenance";
        department = "PWD (Public Works Department)";
        urgency = "High";
        severity = 80;
        time = "48 Hours";
        issues = ["Deep crater forming on high-traffic lane", "Significant risk to two-wheelers"];
        insight = "High risk of localized water logging and potential frame-damage for commuter vehicles during peak transit hours.";
      } else if (hasGarbage) {
        category = "Waste Management";
        department = "Sanitation & Public Health Department";
        urgency = "High";
        severity = 75;
        time = "24 Hours";
        issues = ["Overflowing public bin causing odor", "Infestation risks and blocked sidewalk"];
        insight = "Spillage likely to double in 12 hours due to high density resident turnover, posing health hazards.";
      }

      return res.json({
        category,
        department,
        urgency,
        severityScore: severity,
        formalComplaintText: `To,\nThe Chief Officer,\n${department},\nMunicipal Corporation.\n\nSubject: Formal grievance registration regarding ${category.toLowerCase()} issues at ${location || "Public Street"}.\n\nDear Sir/Madam,\n\nI am writing to officially report a critical civic grievance. ${description}\n\nThis is creating immediate issues including:\n- Public hazards and mobility issues.\n- Sanitation or environmental deterioration.\n\nKindly dispatch field personnel to verify and resolve this matter at your earliest convenience.\n\nSincerely,\nConcerned Citizen`,
        estimatedResolutionTime: time,
        keyIdentifiedIssues: issues,
        predictiveInsight: insight
      });
    }

    let contents: any = `Analyze the citizen report and draft complaint parameters:
Description: "${description}"
Reported Location: "${location || 'Unknown GPS'}"`;

    if (imageBase64) {
      const mime = imageBase64.split(";")[0].split(":")[1] || "image/png";
      const base64Data = imageBase64.split(",")[1] || imageBase64;
      contents = {
        parts: [
          { inlineData: { mimeType: mime, data: base64Data } },
          { text: `Analyze this image showing a civic issue: ${description}. Find potholes, garbage piles, overflows, calculate severity and priority, and suggest a resolution.` }
        ]
      };
    }

    const result = await ai.models.generateContent({
      model: "gemini-3.5-flash",
      contents,
      config: {
        systemInstruction,
        responseMimeType: "application/json",
        responseSchema: complaintSchema,
        temperature: 0.15,
      }
    });

    if (!result.text) {
      throw new Error("No response text from Gemini");
    }

    res.json(JSON.parse(result.text.trim()));
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Failed to process civic complaint" });
  }
});

// ----------------------------------------------------
// Mounting Vite Server & Asset Serving
// ----------------------------------------------------
async function startServer() {
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
    console.log("Vite middleware mounted in dev mode.");
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
    console.log("Static files mounted in production mode.");
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`AURA Server booted successfully on http://0.0.0.0:${PORT}`);
  });
}

startServer();
