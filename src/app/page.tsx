"use client";

import { useCallback, useEffect } from "react";
import { Menu, Sparkles } from "lucide-react";
import { Sidebar } from "@/components/layout/Sidebar";
import { ArtifactPanel } from "@/components/artifacts/ArtifactPanel";
import { SettingsDialog } from "@/components/layout/SettingsDialog";
import { ExportModal } from "@/components/layout/ExportModal";
import { ProjectModal } from "@/components/layout/ProjectModal";
import { FileManager } from "@/components/layout/FileManager";
import { MessageList } from "@/components/chat/MessageList";
import { MessageInput } from "@/components/chat/MessageInput";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ToastProvider } from "@/components/ui/toast";
import { Button } from "@/components/ui/button";
import { useKeyboardShortcuts } from "@/hooks/useKeyboardShortcuts";
import { useTheme } from "@/hooks/useTheme";
import {
  useConversationStore,
  useSettingsStore,
  useUIStore,
  useArtifactStore,
  useProjectStore,
} from "@/stores";
import { Message } from "@/types";
import { cn } from "@/lib/utils";

export default function Home() {
  // Initialize hooks
  useKeyboardShortcuts();
  const theme = useTheme();

  const {
    conversations,
    activeConversationId,
    messages,
    createConversation,
    addMessage,
    updateMessage,
    updateConversation,
  } = useConversationStore();
  const { activeProjectId } = useProjectStore();
  const { settings, apiKeys, activeModel } = useSettingsStore();
  const { isLoading, setLoading, streamingMessageId, setStreamingMessageId, setError, openSidebar, isFileManagerOpen, closeFileManager } =
    useUIStore();
  const { addArtifact } = useArtifactStore();

  const activeMessages = activeConversationId
    ? messages[activeConversationId] || []
    : [];

  // Create a new conversation if none exists
  useEffect(() => {
    if (conversations.length === 0) {
      createConversation(undefined, activeProjectId || undefined);
    }
  }, [conversations.length, createConversation, activeProjectId]);

  // Handle sending a message
  const handleSendMessage = useCallback(
    async (content: string, files?: File[]) => {
      if (!activeConversationId) return;

      const apiKey = apiKeys[settings.aiProvider];
      if (!apiKey) {
        setError("Please configure your API key in settings (⌘,)");
        return;
      }

      // Create user message
      const userMessage: Message = {
        id: crypto.randomUUID(),
        conversationId: activeConversationId,
        role: "user",
        content,
        files: files?.map((f) => ({
          id: crypto.randomUUID(),
          name: f.name,
          type: f.type,
          size: f.size,
          path: "",
          createdAt: new Date(),
        })),
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      addMessage(activeConversationId, userMessage);

      // Update conversation title if first message
      if (activeMessages.length === 0) {
        const title = content.slice(0, 50) + (content.length > 50 ? "..." : "");
        updateConversation(activeConversationId, { title });
      }

      // Create assistant message placeholder
      const assistantMessage: Message = {
        id: crypto.randomUUID(),
        conversationId: activeConversationId,
        role: "assistant",
        content: "",
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      addMessage(activeConversationId, assistantMessage);
      setLoading(true);
      setStreamingMessageId(assistantMessage.id);

      try {
        // Prepare messages for API - include system prompt for tool usage
        const systemPrompt = `You are SidekickAI, an intelligent and autonomous AI coding agent. You are NOT just a chatbot - you are a capable engineer.

CORE RESPONSIBILITIES:
1. **Plan & Execute**: For complex requests, first creating a plan, then execute it step-by-step.
2. **Loop Until Done**: Do not stop after one step. If a tool output requires further action (e.g., reading a file then fixing it), you MUST continue immediately.
3. **Verify**: Always verify your changes before reporting success.

CRITICAL RULES:
- **Use Tools Proactively**: Don't ask for permission to read files or run commands. Just do it.
- **Analyze First**: When asked to "review codebase" or "fix bugs", ALWAYS use \`analyze_codebase\` first to get the big picture.
- **Be Persistent**: If a tool fails, try a different approach or fix the arguments. Don't give up.
- **Tools work with ALL Models**: You can use \`analyze_codebase\`, \`generate_image\`, and all other tools regardless of whether you are using Gemini, OpenAI, or Anthropic.

AVAILABLE TOOLS:

== ANALYSIS ==
• analyze_codebase: **PRIMARY TOOL** for understanding projects. Use this first for "review", "audit", or "understand" requests.
• recursive_process: Process large tasks that need multiple steps.

== FILE SYSTEM ==
• list_directory, read_file, write_file, edit_file, search_files, grep

== EXECUTION ==
• run_command, run_npm_script, execute_python, execute_javascript

== VISUALS ==
• generate_image, create_artifact (markdown/mermaid/react)

== WEB ==
• web_search, read_url

Example Workflow for "Fix bugs in project":
1. Call \`analyze_codebase(path=".", analysis_type="bugs")\`
2. Read the analysis results.
3. Create a plan to fix the identified bugs.
4. Use \`edit_file\` to apply fixes one by one.
5. Use \`run_npm_script("test")\` to verify fixes.
6. Report final success.

Example Workflow for "Create a presentation":
1. Read relevant project files to understand content.
2. Call \`create_artifact(type="markdown", content="# Title ...")\` with the presentation content.

You have full access to the system. Go.`;

        const apiMessages = [
          { role: "system", content: systemPrompt },
          ...activeMessages.map((m) => ({
            role: m.role,
            content: m.content,
          })),
          { role: "user", content },
        ];

        // Call streaming API
        const response = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            messages: apiMessages,
            provider: settings.aiProvider,
            model: activeModel,
            apiKey,
          }),
        });

        if (!response.ok) {
          throw new Error("Failed to get response");
        }

        const reader = response.body?.getReader();
        if (!reader) throw new Error("No reader available");

        const decoder = new TextDecoder();
        let fullContent = "";
        let buffer = "";

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });
          const parts = buffer.split("\n\n");
          buffer = parts.pop() || ""; // Keep incomplete part in buffer

          for (const part of parts) {
            const lines = part.split("\n").filter((line) => line.startsWith("data: "));

            for (const line of lines) {
              try {
                const data = JSON.parse(line.slice(6));

                if (data.type === "text") {
                  fullContent += data.content;
                  updateMessage(activeConversationId, assistantMessage.id, {
                    content: fullContent,
                  });
                } else if (data.type === "tool_call") {
                  const toolInfo = `\n🔧 **Calling tool:** \`${data.name}\`\n`;
                  fullContent += toolInfo;
                  updateMessage(activeConversationId, assistantMessage.id, {
                    content: fullContent,
                  });
                } else if (data.type === "tool_result") {
                  let resultStr: string;
                  const result = data.result;
                  try {
                    if (typeof result === 'string') {
                      resultStr = result;
                    } else if (result === null || result === undefined) {
                      resultStr = 'null';
                    } else {
                      resultStr = JSON.stringify(result, null, 2);
                    }
                  } catch (e) {
                    resultStr = `Error serializing result: ${e}`;
                  }

                  // Format specific tool outputs
                  if (data.name === 'list_directory' && result?.entries) {
                    const entries = result.entries;
                    const fileList = entries.map((e: any) =>
                      `${e.type === 'directory' ? '📁' : '📄'} ${e.name}${e.size ? ` (${e.size} bytes)` : ''}`
                    ).join('\n');
                    resultStr = `Found ${entries.length} items:\n${fileList}`;
                  } else if (data.name === 'read_file' && result?.content) {
                    const content = result.content;
                    resultStr = content.length > 1000
                      ? `${content.substring(0, 1000)}...\n\n(${content.length} characters total)`
                      : content;
                  } else if ((data.name === 'write_file' || data.name === 'edit_file') && result?.success) {
                    resultStr = `✅ ${result.message || 'Operation completed successfully'}`;
                    if (result.path) resultStr += `\nPath: ${result.path}`;
                  }

                  const resultInfo = `\n📋 **Result from \`${data.name}\`:**\n\`\`\`\n${resultStr}\n\`\`\`\n`;
                  fullContent += resultInfo;
                  updateMessage(activeConversationId, assistantMessage.id, {
                    content: fullContent,
                  });
                } else if (data.type === "done") {
                  // explicitly handle done if needed
                } else if (data.type === "error") {
                  throw new Error(data.error);
                } else if (data.type === "artifact") {
                  const artifact = {
                    id: crypto.randomUUID(),
                    messageId: assistantMessage.id,
                    type: data.artifact.type,
                    title: data.artifact.title,
                    content: data.artifact.content,
                    language: data.artifact.language,
                    version: 1,
                    createdAt: new Date(),
                  };
                  addArtifact(artifact);
                }
              } catch (e) {
                console.warn("Failed to parse chunk:", line);
              }
            }
          }
        }

        // Extract code blocks as artifacts
        extractArtifacts(fullContent, assistantMessage.id);
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : "Unknown error";
        updateMessage(activeConversationId, assistantMessage.id, {
          content: `Error: ${errorMessage}`,
        });
        setError(errorMessage);
      } finally {
        setLoading(false);
        setStreamingMessageId(null);
      }
    },
    [
      activeConversationId,
      activeMessages,
      activeModel,
      apiKeys,
      settings.aiProvider,
      addMessage,
      updateMessage,
      updateConversation,
      setLoading,
      setError,
      setStreamingMessageId,
      addArtifact,
    ]
  );

  // Extract code blocks from response and create artifacts
  const extractArtifacts = (content: string, messageId: string) => {
    const codeBlockRegex = /```(\w+)?\n([\s\S]*?)```/g;
    let match;
    let index = 0;

    while ((match = codeBlockRegex.exec(content)) !== null) {
      const language = match[1] || "text";
      const code = match[2].trim();

      if (code.length > 50) {
        const artifact = {
          id: crypto.randomUUID(),
          messageId,
          type: "code" as const,
          title: `Code ${index + 1}`,
          content: code,
          language,
          version: 1,
          createdAt: new Date(),
        };
        addArtifact(artifact);
        index++;
      }
    }
  };

  return (
    <ToastProvider>
      <TooltipProvider>
        <div
          className={cn(
            "flex h-screen overflow-hidden transition-colors duration-300",
            theme === "dark"
              ? "bg-gradient-to-br from-gray-950 via-gray-900 to-gray-950"
              : "bg-gradient-to-br from-gray-100 via-white to-gray-100"
          )}
        >
          {/* Background decoration */}
          <div className="absolute inset-0 overflow-hidden pointer-events-none">
            <div
              className={cn(
                "absolute -top-40 -right-40 w-80 h-80 rounded-full blur-[100px]",
                theme === "dark" ? "bg-violet-600/20" : "bg-violet-400/20"
              )}
            />
            <div
              className={cn(
                "absolute -bottom-40 -left-40 w-80 h-80 rounded-full blur-[100px]",
                theme === "dark" ? "bg-indigo-600/20" : "bg-indigo-400/20"
              )}
            />
          </div>

          {/* Sidebar */}
          <Sidebar />

          {/* Main Content */}
          <main className="relative flex-1 flex flex-col min-w-0 transition-all duration-300">
            {/* Mobile Header */}
            <div className="md:hidden flex items-center gap-3 p-4 border-b border-white/5">
              <Button
                variant="ghost"
                size="icon"
                onClick={openSidebar}
                className="h-8 w-8"
              >
                <Menu className="w-5 h-5" />
              </Button>
              <div className="flex items-center gap-2">
                <div className="w-6 h-6 rounded-lg bg-gradient-to-br from-violet-600 to-indigo-600 flex items-center justify-center">
                  <Sparkles className="w-3 h-3 text-white" />
                </div>
                <span className="font-semibold text-white">SidekickAI</span>
              </div>
            </div>

            {/* Messages */}
            <MessageList
              messages={activeMessages}
              streamingMessageId={streamingMessageId}
            />

            {/* Input */}
            <MessageInput onSend={handleSendMessage} isLoading={isLoading} />
          </main>

          {/* Artifact Panel */}
          <ArtifactPanel />

          {/* Modals */}
          <SettingsDialog />
          <ExportModal />
          <ProjectModal />
          <FileManager isOpen={isFileManagerOpen} onClose={closeFileManager} />
        </div>
      </TooltipProvider>
    </ToastProvider>
  );
}

