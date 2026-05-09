// =============================================
// Arab Annotators - AI Agent (LangGraph)
// Preserved + Enhanced with taskId context
// =============================================
import { StateGraph, Annotation } from "@langchain/langgraph";
import { ChatGoogleGenerativeAI } from "@langchain/google-genai";
import { SystemMessage, HumanMessage } from "@langchain/core/messages";
import { generateAIResponse } from "./services/aiProvider.js";
import dotenv from "dotenv";
dotenv.config();

// ── State Definition (unchanged) ────────────
const AgentState = Annotation.Root({
  task:       Annotation({ reducer: (x, y) => y ?? x, default: () => "" }),
  taskId:     Annotation({ reducer: (x, y) => y ?? x, default: () => null }),
  taskContext:Annotation({ reducer: (x, y) => y ?? x, default: () => null }),
  analysis:   Annotation({ reducer: (x, y) => y ?? x, default: () => "" }),
  assignedTo: Annotation({ reducer: (x, y) => y ?? x, default: () => "" }),
  result:     Annotation({ reducer: (x, y) => y ?? x, default: () => "" }),
  qa:         Annotation({ reducer: (x, y) => y ?? x, default: () => "" }),
  logs:       Annotation({ reducer: (x, y) => x.concat(y), default: () => [] }),
});

// ── Unified Agent Node ───────────────────────
const unifiedAgent = async (state) => {
  console.log("--- PROCESSING TASK (UNIFIED) ---");

  const contextBlock = state.taskContext
    ? `\n\nTask Context:\nTitle: ${state.taskContext.title}\nDescription: ${state.taskContext.description}\nStatus: ${state.taskContext.status}\n`
    : '';

  const systemPrompt = `You are an expert AI assistant for Arab Annotators, an Arabic NLP annotation platform.
Your job is to:
1. Analyze the task or question.
2. Provide a clear, helpful response.
3. If this is an annotation task, give guidance on how to complete it accurately.
${contextBlock}
Respond in the same language as the user (Arabic or English). Be concise and practical.`;

  try {
    console.log(">>> INVOKING AI PROVIDER...");
    const result = await generateAIResponse({
      messages:     [{ role: 'user', content: state.task }],
      systemPrompt,
    });

    console.log(">>> AI RESPONSE RECEIVED");
    return {
      analysis:   "Analyzed and executed",
      result,
      assignedTo: "unified_agent",
      qa:         "Self-reviewed",
      logs:       ["Task processed successfully"],
    };
  } catch (error) {
    console.error("Error in unifiedAgent:", error.message);
    if (error.message.includes("429") || error.message.includes("QUOTA"))
      throw new Error(`GEMINI_QUOTA_ERROR: ${error.message}`);
    if (error.message.includes("401") || error.message.includes("AUTH"))
      throw new Error(`GEMINI_AUTH_ERROR: ${error.message}`);
    throw error;
  }
};

// ── Build Graph (unchanged structure) ────────
const workflow = new StateGraph(AgentState)
  .addNode("agent", unifiedAgent)
  .addEdge("__start__", "agent")
  .addEdge("agent", "__end__");

export const agent = workflow.compile();
