---
"@backcast/ai": minor
"@backcast/web": minor
---

The AI assistant's chat, on every brand's new Assistant tab (ADR 0024). Ask about the brand's numbers. While it works, the chat lists each tool it reads, then shows the answer once its numbers are checked. Each answer is labelled as an AI draft with the model's name, marks any number that couldn't be checked against the data, and shows which tools ran with what input. Your conversations about the brand are private to you, and you can delete them. The assistant is no longer in preview: the `BACKCAST_AI` setting is gone, and the AI settings are always under Workspace > AI. A server that still sets `BACKCAST_AI` can leave it, since nothing reads it.
