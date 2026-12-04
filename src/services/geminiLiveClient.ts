import { GoogleGenAI, LiveServerMessage, Modality, Session } from '@google/genai';
import {
  LIVE_FUNCTION_DECLARATIONS,
  ToolExecutionCallbacks,
  executeToolCall,
} from '../ai/tools.ts';
import { sanitizeForSpeech } from '../ai/systemPrompt.ts';

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToInt16Array(base64: string): Int16Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Int16Array(bytes.buffer);
}

export interface LiveSessionHandlers {
  onStatusChange: (status: 'connecting' | 'connected' | 'listening' | 'speaking' | 'closed' | 'error', detail?: string) => void;
  onUserTranscript: (text: string) => void;
  onAssistantTranscript: (text: string, toolsExecuted?: string[]) => void;
  onInterrupted: () => void;
}

export class GeminiLiveVoiceSession {
  private session: Session | null = null;
  private inputCtx: AudioContext | null = null;
  private outputCtx: AudioContext | null = null;
  private micStream: MediaStream | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private activeSources: Set<AudioBufferSourceNode> = new Set();
  private nextPlaybackTime: number = 0;
  private assistantTextBuffer: string = '';
  private executedToolsInTurn: string[] = [];
  private isClosed: boolean = false;

  async connect(params: {
    apiKeyOrToken: string;
    isEphemeralToken?: boolean;
    systemInstruction: string;
    toolCallbacks: ToolExecutionCallbacks;
    handlers: LiveSessionHandlers;
  }): Promise<void> {
    const {
      apiKeyOrToken,
      isEphemeralToken = false,
      systemInstruction,
      toolCallbacks,
      handlers,
    } = params;

    handlers.onStatusChange('connecting');

    const ai = isEphemeralToken
      ? new GoogleGenAI({
          apiKey: apiKeyOrToken,
          httpOptions: { apiVersion: 'v1alpha' },
        })
      : new GoogleGenAI({ apiKey: apiKeyOrToken });

    this.outputCtx = new AudioContext({ sampleRate: 24000 });

    this.session = await ai.live.connect({
      model: 'gemini-3.8-live',
      config: {
        responseModalities: [Modality.AUDIO],
        systemInstruction: { parts: [{ text: systemInstruction }] },
        tools: [{ functionDeclarations: LIVE_FUNCTION_DECLARATIONS }],
        inputAudioTranscription: {},
        outputAudioTranscription: {},
      },
      callbacks: {
        onopen: () => {
          if (!this.isClosed) {
            handlers.onStatusChange('connected');
          }
        },
        onmessage: async (message: LiveServerMessage) => {
          await this.handleServerMessage(message, toolCallbacks, handlers);
        },
        onerror: (ev) => {
          handlers.onStatusChange(
            'error',
            ev instanceof ErrorEvent ? ev.message : 'Error de conexión con Gemini Live'
          );
        },
        onclose: () => {
          if (!this.isClosed) {
            this.cleanupAudio();
            handlers.onStatusChange('closed');
          }
        },
      },
    });

    await this.startMicCapture(handlers);
  }

  private async startMicCapture(handlers: LiveSessionHandlers): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Este navegador no permite captura de micrófono en tiempo real.');
    }

    this.micStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
        sampleRate: 16000,
      },
    });

    this.inputCtx = new AudioContext({ sampleRate: 16000 });
    await this.inputCtx.audioWorklet.addModule('/pcm-processor.js');

    const source = this.inputCtx.createMediaStreamSource(this.micStream);
    this.workletNode = new AudioWorkletNode(this.inputCtx, 'pcm-capture-processor');

    this.workletNode.port.onmessage = (event: MessageEvent<ArrayBuffer>) => {
      if (!this.session || this.isClosed) return;
      const base64 = arrayBufferToBase64(event.data);
      this.session.sendRealtimeInput({
        audio: { data: base64, mimeType: 'audio/pcm;rate=16000' },
      });
    };

    // Conectado a un Gain silenciado para que el AudioWorklet procese sin eco local
    const silentGain = this.inputCtx.createGain();
    silentGain.gain.value = 0;
    source.connect(this.workletNode);
    this.workletNode.connect(silentGain);
    silentGain.connect(this.inputCtx.destination);

    handlers.onStatusChange('listening');
  }

  private async handleServerMessage(
    message: LiveServerMessage,
    toolCallbacks: ToolExecutionCallbacks,
    handlers: LiveSessionHandlers
  ): Promise<void> {
    const content = message.serverContent;

    if (content?.interrupted) {
      this.stopPlaybackQueue();
      handlers.onInterrupted();
      handlers.onStatusChange('listening');
    }

    if (content?.inputTranscription?.text) {
      const userTxt = content.inputTranscription.text.trim();
      if (userTxt) {
        handlers.onUserTranscript(userTxt);
      }
    }

    if (content?.outputTranscription?.text) {
      this.assistantTextBuffer += content.outputTranscription.text;
    }

    if (content?.modelTurn?.parts) {
      for (const part of content.modelTurn.parts) {
        if (part.inlineData?.data) {
          this.enqueuePcm24kAudio(part.inlineData.data);
          handlers.onStatusChange('speaking');
        }
        if (part.text) {
          this.assistantTextBuffer += part.text;
        }
      }
    }

    if (message.toolCall?.functionCalls?.length && this.session) {
      const functionResponses = [];
      for (const call of message.toolCall.functionCalls) {
        const name = call.name || '';
        const result = await executeToolCall(
          name,
          call.args as Record<string, unknown> | undefined,
          toolCallbacks
        );
        if (name) this.executedToolsInTurn.push(name);
        functionResponses.push({
          id: call.id || name,
          name,
          response: result,
        });
      }
      this.session.sendToolResponse({ functionResponses });
    }

    if (content?.turnComplete) {
      const clean = sanitizeForSpeech(this.assistantTextBuffer);
      if (clean) {
        handlers.onAssistantTranscript(
          clean,
          this.executedToolsInTurn.length ? [...this.executedToolsInTurn] : undefined
        );
      }
      this.assistantTextBuffer = '';
      this.executedToolsInTurn = [];
      if (!this.isClosed) {
        handlers.onStatusChange('listening');
      }
    }
  }

  private enqueuePcm24kAudio(base64Data: string): void {
    if (!this.outputCtx) return;
    if (this.outputCtx.state === 'suspended') {
      void this.outputCtx.resume();
    }

    const int16 = base64ToInt16Array(base64Data);
    const float32 = new Float32Array(int16.length);
    for (let i = 0; i < int16.length; i++) {
      float32[i] = int16[i] / 32768;
    }

    const buffer = this.outputCtx.createBuffer(1, float32.length, 24000);
    buffer.copyToChannel(float32, 0);

    const source = this.outputCtx.createBufferSource();
    source.buffer = buffer;
    source.connect(this.outputCtx.destination);

    const now = this.outputCtx.currentTime;
    const startAt = Math.max(now + 0.02, this.nextPlaybackTime);
    source.start(startAt);
    this.nextPlaybackTime = startAt + buffer.duration;

    this.activeSources.add(source);
    source.onended = () => {
      this.activeSources.delete(source);
    };
  }

  stopPlaybackQueue(): void {
    for (const src of this.activeSources) {
      try {
        src.stop();
      } catch {
        // Ignorar si ya terminó
      }
    }
    this.activeSources.clear();
    if (this.outputCtx) {
      this.nextPlaybackTime = this.outputCtx.currentTime;
    } else {
      this.nextPlaybackTime = 0;
    }
  }

  sendTextTurn(text: string): void {
    if (!this.session || !text.trim()) return;
    this.stopPlaybackQueue();
    this.session.sendRealtimeInput({ text: text.trim() });
  }

  private cleanupAudio(): void {
    this.stopPlaybackQueue();
    if (this.workletNode) {
      this.workletNode.disconnect();
      this.workletNode = null;
    }
    if (this.micStream) {
      this.micStream.getTracks().forEach((t) => t.stop());
      this.micStream = null;
    }
    if (this.inputCtx) {
      void this.inputCtx.close();
      this.inputCtx = null;
    }
    if (this.outputCtx) {
      void this.outputCtx.close();
      this.outputCtx = null;
    }
  }

  disconnect(): void {
    this.isClosed = true;
    this.cleanupAudio();
    if (this.session) {
      try {
        this.session.close();
      } catch {
        // Ignorar cierre previo
      }
      this.session = null;
    }
  }
}
