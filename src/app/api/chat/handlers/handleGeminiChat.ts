import type { ToolContext } from "@/lib/ai/tools";
import { toolRegistry } from "@/lib/ai/tools";

// Handle Gemini chat with function calling
export async function handleGeminiChat(
    controller: ReadableStreamDefaultController,
    encoder: TextEncoder,
    apiKey: string,
    model: string | undefined,
    messages: Array<{ role: string; content: string }>,
    options: Record<string, unknown>,
    tools: ReturnType<typeof toolRegistry.list>,
    toolContext: ToolContext
) {
    try {
        const { GoogleGenerativeAI } = await import("@google/generative-ai");
        const genAI = new GoogleGenerativeAI(apiKey);

        console.log('[Gemini] Starting chat with model:', model || "gemini-2.0-flash-exp");
        console.log('[Gemini] Messages count:', messages.length);
        console.log('[Gemini] Tools count:', tools.length);

        // Build function declarations for Gemini (cast to any to avoid strict SDK type checking)
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const functionDeclarations: any[] | undefined = tools.length > 0 ? tools.map(tool => ({
            name: tool.name,
            description: tool.description,
            parameters: tool.parameters,
        })) : undefined;

        // Extract system message for Gemini
        const systemMessage = messages.find(msg => msg.role === "system");
        const nonSystemMessages = messages.filter(msg => msg.role !== "system");

        // Configure model with or without tools
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const modelConfig: any = {
            model: model || "gemini-2.0-flash-exp",
        };

        if (systemMessage) {
            modelConfig.systemInstruction = systemMessage.content;
        }

        if (functionDeclarations && functionDeclarations.length > 0) {
            modelConfig.tools = [{ functionDeclarations }];
            modelConfig.toolConfig = { functionCallingConfig: { mode: "AUTO" } };
        }

        const genModel = genAI.getGenerativeModel(modelConfig);

        // Convert messages to Gemini format (excluding system message)
        const history = nonSystemMessages.slice(0, -1).map((msg) => ({
            role: msg.role === "assistant" ? "model" : "user",
            parts: [{ text: msg.content }],
        }));

        const lastMessage = nonSystemMessages[nonSystemMessages.length - 1];

        const chat = genModel.startChat({
            history,
            generationConfig: {
                temperature: (options.temperature as number) ?? 0.7,
                maxOutputTokens: (options.maxTokens as number) ?? 8192,
            },
        });

        // Loop to handle function calls
        let currentContent: string | { functionResponse: { name: string; response: unknown } } = lastMessage.content;
        let maxIterations = 100; // Increased for autonomy
        console.log(`[Gemini] Starting loop with ${maxIterations} max iterations`);

        while (maxIterations > 0) {
            maxIterations--;

            // Send message (either text or function response)
            const messageToSend = typeof currentContent === "string"
                ? currentContent
                : { functionResponse: currentContent.functionResponse };

            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const result = await chat.sendMessageStream(messageToSend as any);
            let functionCall: { name: string; args: Record<string, unknown> } | null = null;

            for await (const chunk of result.stream) {
                const candidate = chunk.candidates?.[0];
                console.log('[Gemini] Received chunk:', JSON.stringify(candidate?.content?.parts?.map(p =>
                    'text' in p ? { text: p.text?.substring(0, 50) } :
                        'functionCall' in p ? { functionCall: p.functionCall?.name } :
                            { unknown: Object.keys(p) }
                )));

                if (candidate?.content?.parts) {
                    for (const part of candidate.content.parts) {
                        // Check for function calls
                        if ("functionCall" in part && part.functionCall) {
                            functionCall = {
                                name: part.functionCall.name,
                                args: (part.functionCall.args || {}) as Record<string, unknown>,
                            };
                            const toolCallData = JSON.stringify({
                                type: "tool_call",
                                name: functionCall.name,
                                args: functionCall.args,
                            });
                            controller.enqueue(encoder.encode(`data: ${toolCallData}\n\n`));
                        }
                        // Handle text
                        if ("text" in part && part.text) {
                            console.log('[Gemini] Sending text:', part.text.substring(0, 100));
                            const data = JSON.stringify({ type: "text", content: part.text });
                            controller.enqueue(encoder.encode(`data: ${data}\n\n`));
                        }
                    }
                } else {
                    console.log('[Gemini] No content in candidate:', JSON.stringify(candidate));
                }
            }

            // If there was a function call, execute it and continue
            if (functionCall) {
                try {
                    const toolResult = await toolRegistry.execute(
                        functionCall.name,
                        functionCall.args,
                        toolContext
                    );

                    const toolResultData = JSON.stringify({
                        type: "tool_result",
                        name: functionCall.name,
                        result: toolResult,
                    });
                    controller.enqueue(encoder.encode(`data: ${toolResultData}\n\n`));

                    // Continue with function response
                    // Continue with function response
                    const resultStr = JSON.stringify(toolResult);
                    let responseObj: any;

                    if (resultStr.length > 50000) {
                        responseObj = { result: resultStr.substring(0, 50000) + "... (truncated)" };
                    } else if (typeof toolResult === 'object' && toolResult !== null) {
                        responseObj = { ...toolResult };
                    } else {
                        responseObj = { result: toolResult };
                    }

                    // Inject system instruction
                    responseObj._system_instruction = "The tool execution is complete. You MUST now proceed to the next step of your plan or generate a response. Do not stop.";

                    currentContent = {
                        functionResponse: {
                            name: functionCall.name,
                            response: responseObj,
                        },
                    };
                } catch (error) {
                    const errorResult = {
                        success: false,
                        error: error instanceof Error ? error.message : "Tool execution failed",
                    };

                    const toolResultData = JSON.stringify({
                        type: "tool_result",
                        name: functionCall.name,
                        result: errorResult,
                    });
                    controller.enqueue(encoder.encode(`data: ${toolResultData}\n\n`));

                    currentContent = {
                        functionResponse: {
                            name: functionCall.name,
                            response: errorResult,
                        },
                    };
                }
            } else {
                console.log(`[Gemini] Loop ending without function call`);

                // Safeguard (Gemini usually sends text if no function call, but just in case)
                if (maxIterations < 99 && typeof currentContent === "object") {
                    // If we are looping back a function result but got no new function call or text...
                    // Gemini logic is slightly different, it streams text or functionCall. 
                    // If we get neither, we break.
                }
                break;
            }
        }
    } catch (error) {
        console.error('[Gemini] Error:', error);
        const errorMessage = error instanceof Error ? error.message : 'Unknown Gemini error';
        const errorData = JSON.stringify({ type: "error", error: errorMessage });
        controller.enqueue(encoder.encode(`data: ${errorData}\n\n`));
    }
}
