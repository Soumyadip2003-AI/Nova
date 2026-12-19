import {
  rustDetectQuestionOrCode,
  rustIsDefinitelyQuestion,
} from "@/lib/rust-core/index.mjs";

/**
 * Detects whether user input is a question/conversation or a code generation request.
 * Powered by the compiled Rust WASM core (`rust/nova-core/src/intent.rs`).
 */
export interface DetectionResult {
  isQuestion: boolean;
  confidence: number;
  matchedPattern?: string;
}

/**
 * Analyzes user input to determine if it's a question or code request
 */
export function detectQuestionOrCode(input: string): DetectionResult {
  return rustDetectQuestionOrCode(input);
}

/**
 * Quick check if input is definitely a question
 */
export function isDefinitelyQuestion(input: string): boolean {
  return rustIsDefinitelyQuestion(input);
}
