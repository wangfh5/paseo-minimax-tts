MiniMax speech reads an agent's final reply aloud with MiniMax text-to-speech. A player row under each completed reply lets you play, pause, and seek. While audio is loaded, the bottom of the sidebar shows which chat it belongs to, with pause and stop buttons.

Setup needs a MiniMax API key; speech is billed to your MiniMax account. Open this plugin's settings from Settings, then Plugins, enter the key, and pick the China or global region that matches it. Model, voice, and the audio cache size are also set there.

Automatic speech is off by default. **Synthesize** generates audio as soon as a reply finishes, so Play starts instantly, and is billed even if you never listen. **Play** also plays new replies in order while Paseo is open. Set a default in settings, or change it for one chat from the Auto control in its player row.

Only the daemon talks to MiniMax, sending the reply's text. Before sending, it shortens long file paths to their last meaningful name and URLs to their site name, and strips Markdown and LaTeX markup, so they are not read out character by character.

**Speech cleaning (LLM)** is optional and off by default. It has a language model rewrite replies as natural spoken text: **Smart** only for replies with code, tables, math, or similar, **Always** for every reply. Use a MiniMax text model with the same key, or any provider set up in Paseo. The original reply is sent to that model, which adds one model request per synthesized reply, billed by MiniMax or counted by that provider. If it fails, the built-in rules are used.

The key is stored in `~/.paseo-minimax-tts/settings.json`, readable only by your user and never sent back to the app. Generated audio is cached in `~/.paseo-minimax-tts/audio` (512 MB by default), so replaying a reply is not billed again.

Other plugins on the same daemon can have text spoken with these settings, billed to the same account; they get the audio, never the key. Homebot Channels uses this for voice replies in Slack and Feishu.

Desktop and web get the full player. The iOS and Android apps play replies through Paseo's audio playback, which cannot pause, seek, or stop, so a reply plays to the end once started. Only the latest 20 replies can be newly synthesized, and none from before a daemon restart; audio already in the cache still plays. A chat archived as soon as its turn ends, as scheduled runs are by default, gets no player row. If an agent splits its answer into several messages, only the last one is read.
