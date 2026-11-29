import { initLlama } from "llama.rn";

export type ChatRole = "system" | "user" | "assistant";
export type ChatTurn = { role: ChatRole; content: string };
export type EngineOptions = {
  modelUri: string;
  contextSize?: number;
  gpuLayers?: number;
  threads?: number;
};

type NativeContext = Awaited<ReturnType<typeof initLlama>>;

/**
 * Owns one native llama.cpp context. Keep this instance alive across turns
 * so the loaded model and KV cache can be reused instead of reloading per message.
 */
export class LocalModelSession {
  private context: NativeContext | null = null;
  private busy = false;

  async load(options: EngineOptions) {
    if (this.context) return;
    if (!options.modelUri.startsWith("file://")) {
      throw new Error("The model must be selected from local device storage.");
    }
    this.context = await initLlama({
      model: options.modelUri,
      n_ctx: options.contextSize ?? 4096,
      n_threads: options.threads,
      n_gpu_layers: options.gpuLayers ?? 0,
      use_mlock: true,
    });
  }

  isLoaded() {
    return this.context !== null;
  }

  async chat(
    messages: ChatTurn[],
    options: { maxTokens?: number; temperature?: number; onToken?: (token: string) => void } = {},
  ) {
    if (!this.context) throw new Error("Load a local GGUF model before starting AI Core.");
    if (this.busy) throw new Error("AI Core is already generating a response.");
    this.busy = true;
    try {
      const result = await this.context.completion(
        {
          messages,
          n_predict: options.maxTokens ?? 512,
          temperature: options.temperature ?? 0.7,
          stop: ["</s>", "<|end|>", "<|eot_id|>", "<|end_of_text|>", "<|im_end|>", "<|EOT|>", "<|END_OF_TURN_TOKEN|>", "<|end_of_turn|>", "<|endoftext|>"],
        },
        (data) => options.onToken?.(data.token),
      );
      return { text: result.text, timings: result.timings };
    } finally {
      this.busy = false;
    }
  }

  async unload() {
    if (!this.context) return;
    const context = this.context;
    this.context = null;
    await context.release();
  }
}
