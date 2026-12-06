import { describe, it, expect } from "vitest";
import { answerForm, pickOption, savedAnswer, type FormQuestion } from "@/agents/answers";

const saved = { phone: "555-0100", phoneCountry: "United States (+1)", workAuthorized: "Yes", sponsorship: "No", yearsExperience: "12", salary: "$220,000", gender: "" };

describe("application answers", () => {
  it("picks options for saved answers", () => {
    expect(pickOption("Yes", ["Select an option", "Yes", "No"])).toBe("Yes");
    expect(pickOption("United States (+1)", ["India (+91)", "United States (+1)"])).toBe("United States (+1)");
    expect(pickOption("Master's Degree", ["Bachelor's Degree", "Master's Degree", "Doctorate"])).toBe("Master's Degree");
  });

  it("fills saved topics and leaves skill-years and unknowns alone", () => {
    const q = (label: string, type: FormQuestion["type"] = "text", options?: string[]): FormQuestion => ({ id: label, label, type, options });
    expect(savedAnswer(q("Mobile phone number"), saved)).toBe("555-0100");
    expect(savedAnswer(q("Phone country code", "select", ["India (+91)", "United States (+1)"]), saved)).toBe("United States (+1)");
    expect(savedAnswer(q("Will you now or in the future require sponsorship for employment visa status?", "radio", ["Yes", "No"]), saved)).toBe("No");
    expect(savedAnswer(q("Are you legally authorized to work in the United States?", "radio", ["Yes", "No"]), saved)).toBe("Yes");
    expect(savedAnswer(q("What is your desired salary?", "number"), saved)).toBe("220000");
    expect(savedAnswer(q("How many years of work experience do you have with Python?", "number"), saved)).toBeNull();
    expect(savedAnswer(q("Gender", "select", ["Male", "Female", "Decline"]), saved)).toBeNull();
  });

  it("asks Claude only for what saved answers don't cover, and keeps options exact", async () => {
    let asked: string[] = [];
    const client = { beta: { messages: { parse: async (req: { messages: { content: string }[] }) => {
      const qs = JSON.parse(req.messages[0].content.split("<questions>\n")[1].split("\n</questions>")[0]) as { id: string }[];
      asked = qs.map((x) => x.id);
      return { stop_reason: "end_turn", parsed_output: { answers: [
        { id: "py", value: "8 years", note: "Python in every role since 2014" },
        { id: "rag", value: "yes", note: "RAG on resume" },
      ] } };
    } } } } as never;
    const out = await answerForm(client, [
      { id: "phone", label: "Mobile phone number", type: "text" },
      { id: "py", label: "How many years of work experience do you have with Python?", type: "number" },
      { id: "rag", label: "Have you built RAG systems?", type: "radio", options: ["Yes", "No"] },
      { id: "gender", label: "Gender", type: "select", options: ["Male", "Female"] },
    ], "resume", saved, "FDE at Acme");
    expect(asked).toEqual(["py", "rag"]);
    expect(out).toEqual([
      { id: "phone", value: "555-0100", source: "saved" },
      { id: "py", value: "8", source: "resume", note: "Python in every role since 2014" },
      { id: "rag", value: "Yes", source: "resume", note: "RAG on resume" },
      { id: "gender", value: null, source: "none", note: "add this to your saved answers in Settings" },
    ]);
  });
});
