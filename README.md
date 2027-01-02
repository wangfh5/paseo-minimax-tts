# Paseo MiniMax TTS

[简体中文](README.zh-CN.md)

A small [Paseo](https://paseo.sh) plugin that reads the final reply of each agent turn aloud with [MiniMax](https://www.minimax.io) text-to-speech. A compact player row appears under every completed reply in the chat. This is an early version and not a replacement for Paseo's built-in voice mode.

Unofficial: this project is not affiliated with MiniMax or Paseo.

## In action

**Listen right below the reply.** Press Play to read the final answer aloud, pause when you need to, and drag the progress bar to skip ahead. Shown here paused at 0:07.

![Inline player beneath a completed reply, with playback progress and an Auto control](docs/images/inline-player.png)

**Choose automatic speech for each chat.** Open **Auto** to choose manual playback (`Off`), prepare audio in advance (`Synthesize`), or play new replies automatically (`Play`).

![The expanded Auto control with Off, Synthesize, and Play options for this chat](docs/images/chat-auto.png)

**Control playback from any page.** The sidebar shows the current chat, with resume and stop controls. Click its title to return to that chat.

<img src="docs/images/now-playing.png" alt="Sidebar now-playing control, paused in the Hello chat, with resume and stop buttons" width="320">

Screenshots captured from the Paseo web app on macOS, cropped to the plugin controls.

## Features

- **Global now-playing control.** While audio is loaded and not finished, a row appears at the bottom of the sidebar with the chat's title and buttons to pause or resume and to stop. Clicking the row opens the chat that owns the audio so you can use its progress bar (it opens the chat, it cannot scroll to the exact reply). Stop ends the current audio and discards any queued auto-play replies, so you can always silence playback from any page. Archiving or deleting a chat also stops its audio and drops its queued replies.
- **Inline player in the chat.** After each turn, a row under the final reply lets you synthesize, play, pause, drag the progress bar to seek, and cancel synthesis.
- **Settings page** for the API key, China or global region, model and voice.
- **Automatic speech, three modes, off by default.** `Off` speaks only when you press Play. `Synthesize` makes the daemon generate speech as soon as a reply completes and cache it, so Play is instant. `Play` also plays it automatically. Set a global default, or override it for a single chat with the **Auto** control in that chat's player row.
- **Row status:** `Read aloud` (synthesized when you press Play), `Synthesizing…`, `Ready` (cached, plays instantly) or `Expired` (the reply is no longer in memory and cannot be played again).
- **Speech-friendly text cleanup.** Before synthesis, Markdown formatting, links, bare URLs, long file paths, inline LaTeX math, and long hashes/UUIDs are simplified so replies do not read entire directory trees or URLs aloud.
- **Optional LLM speech cleaning, off by default.** A language model can rewrite a reply into natural spoken text before synthesis. `Off` uses only the built-in rules above. `Smart` calls the model only when a reply contains things like code, tables, math, machine IDs, or several paths or URLs, and leaves plain prose to the rules. `Always` rewrites every reply. The model is either a MiniMax text model, using the same API key, or any provider set up in Paseo. If it fails or times out, the built-in rules are used instead.
- **Any length.** Long replies are split at paragraph and sentence boundaries, synthesized part by part and joined into one file. Finished parts are cached, so a retry after a failure only pays for the remaining parts.
- **Speech for other plugins.** Another plugin on the same daemon can have any text spoken with your settings; see [For other plugins](#for-other-plugins). [Homebot Channels](https://github.com/wangfh5/paseo-homebot-channels) uses it for voice replies in Slack and Feishu.
- **Disk cache with a size limit** that you set and can clear from the settings page.
- Only the last assistant message after a successful turn is read. Tool calls, reasoning and intermediate assistant messages are never joined into it.

## Requirements and installation

- Paseo 0.19.1 or newer.
- Desktop and web use browser audio with the full player. The iOS and Android apps use Paseo's `playAudio`, which only plays to the end: the row shows Play and then `Playing…`, with no pause, progress bar, or stop button, and other rows wait until the current reply finishes. The now-playing row only opens the chat. Tested on a phone: playback pauses while the app is in the background and continues when you return to it.
- A MiniMax API key. Synthesis is billed to your MiniMax account.

Plugins are trusted, unsandboxed code. Review the source and make sure plugins are enabled on your daemon, then:

```sh
paseo plugin add wangfh5/minimax-tts
paseo plugin ls
```

Update with `paseo plugin update paseo-minimax-tts`. To work on a local checkout instead:

```sh
npm ci
npm run typecheck
npm test
paseo plugin add /absolute/path/to/paseo-minimax-tts
```

After editing the source, run `paseo plugin reload paseo-minimax-tts`. There is no need to restart the daemon.

## Usage

1. Open **Settings → Plugins** in Paseo and click **MiniMax speech**: its settings are on that page. In older Paseo versions, click the **…** menu of paseo-minimax-tts and choose **Settings**. You can also search **MiniMax speech settings** in the command palette (⌘K).
2. Enter your API key, pick the region that matches the key, and click **Save**.
3. Finish a new agent turn and press **Play** in the player row under the reply.
4. If the browser blocks autoplay, press **Play** again.
5. For automatic speech, choose `Synthesize` or `Play` under **Automatic speech** and save. To change it for one chat only, use **Auto** in that chat's player row. A chat setting applies to replies that finish afterwards, and chats you have not set follow the global default. Region, model and voice are under **Advanced**.
6. For LLM cleaning, choose `Smart` or `Always` under **Speech cleaning (LLM)**, pick **MiniMax** or **Paseo provider** and a model, and save. You can also replace the cleaning prompt there.

The settings page brings together the API key, global automatic speech mode, LLM speech cleaning, region, model, voice, and audio cache. Below, cleaning is set to `Smart` and **Advanced** is expanded; the saved key is never displayed.

<img src="docs/images/settings.png" alt="MiniMax speech settings with automatic speech modes, LLM speech cleaning set to Smart, China and Global regions, model, voice, and audio cache controls" width="640">

Defaults: model `speech-2.8-hd`, voice `Chinese (Mandarin)_Warm_Girl`, region `cn`, LLM cleaning `Off`. When LLM cleaning is on, it uses MiniMax with `MiniMax-M3.1-Flash` unless you change it. You provide the key. Keys for China subscriptions and pay-as-you-go accounts have different quotas, so use the key that matches your account and region.

## Privacy and storage

- Only the daemon talks to MiniMax. The text of the selected reply is sent to the API of the chosen region and uses your account quota.
- With LLM cleaning on, the original reply, before the built-in rules shorten anything, is also sent to the cleaning model. With MiniMax that is one extra text model request to the same region, billed to the same account. With a Paseo provider, the plugin starts a temporary background agent in an empty temporary folder and archives it afterwards; the text goes to that provider and uses its quota. Cleaning runs only when a reply is synthesized, so replaying cached audio costs nothing extra.
- The key and settings are stored in `~/.paseo-minimax-tts/settings.json` of the daemon user (directory `0700`, file `0600`). This is plain text protected by file permissions, not an encrypted vault. On Windows these permissions are not enforced.
- The settings RPC only reports whether a key exists and never returns it. Leaving the key field empty keeps the old key, and you can delete it.
- The text of the latest 20 replies is kept only in daemon memory and is cleared on reload or restart.
- Generated audio is cached as plain MP3 files in `~/.paseo-minimax-tts/audio/` (directory `0700`, files `0600`, named by hash). Audio is found by a reply's text, so the same text is billed once, whether a player row, automatic speech or another plugin asks for it. A reply you have already synthesized plays again without being billed again, also after a plugin reload or a daemon restart, because its player row stays in the chat (checked on Paseo 0.22.3). The total size limit defaults to 512 MB and is set under **Audio cache** in the settings page, which also shows current usage and can clear the cache. The least recently used files are removed first, and lowering the limit takes effect immediately. The limit is a hard cap, so a single recording larger than the limit is not cached and must be synthesized again to replay. The cache key includes the model, voice and LLM cleaning settings, so changing any of them generates new audio. Delete the directory if you no longer want it. If a reply's text is gone from memory and its audio has been evicted, it cannot be synthesized again.
- Any plugin on this daemon can request speech, which is billed to your account. It gets the audio, never the key.
- Do not commit keys, settings, generated audio or `node_modules`.

## Limitations

- The player row is a separate plugin timeline row under the reply, not part of the message bubble. A chat that is archived as soon as its turn ends, as scheduled runs are by default, gets no player row and no automatic speech, because Paseo does not accept new rows in archived chats. There is a single shared audio, so only one reply plays at a time.
- The Paseo SDK has no final or channel marker. The plugin uses a conservative rule: the turn succeeded and the last meaningful message is assistant text. If a final answer is sent as several messages only the last one is read, and a closing comment cannot be told apart from a final answer.
- The global automatic speech mode is a daemon-wide setting, not per device. Per-chat overrides are stored per agent in the same settings file, and the control appears once a chat has its first reply. `Synthesize` and `Play` generate and bill speech in the daemon even if no client is listening. Several clients may play at the same time.
- Automatic playback runs while the Paseo app is open with the plugin loaded. New auto-play replies are queued in the order they finish and play one after another. A paused reply holds the queue, a failed one does not, and the initial snapshot after a reconnect is never played. The queue lives in client memory.
- Browser autoplay policy, background suspension or closing the app can prevent playback.
- There is no length limit. Replies over 2,000 characters are split into several MiniMax requests (MiniMax accepts under 10,000 characters per request), so cost grows with length and automatic modes will not refuse a very long reply. Each request times out after 60 seconds and synthesis can be canceled at any time.
- Speech has only been tested against the China region. Requests to the global region are covered by mocked tests only.
- `npm audit` reports upstream warnings. They come from the development toolchain of `react-native`; the plugin ships no runtime dependencies.

## For other plugins

Two RPCs of plugin `paseo-minimax-tts` let another plugin on the same daemon speak text. They are called like any plugin RPC, for example with `invokePluginRpc` on a client connection.

- `settings.get` with `{}` tells whether it can work: `speaksText` is `true` in versions that have the RPC below, and `hasKey` says whether an API key is saved.
- `speech.speak-text` with `{ text }` (1 to 10,000 characters, Markdown allowed) returns `{ audio: { base64, mimeType: "audio/mpeg" } }`. The text is cleaned, split, synthesized and cached like a reply. Paseo ends every plugin RPC after 30 seconds, so after 20 seconds it returns `{ audio: null }` while the work goes on: call it again with the same text until the audio is there. Repeated calls join the running work and are not billed again. A failure is thrown as an error.

## Development

```sh
npm run typecheck
npm test
# Read-only RPC check against a local daemon: no key is printed and no audio is synthesized
npx tsx server/rpc-check.ts ws://127.0.0.1:6767/ws
# Triggers paid synthesis of the latest reply, so finish a new agent turn first
npx tsx server/rpc-check.ts ws://127.0.0.1:6767/ws --synthesize-latest
```

The tests cover final message selection, settings storage and migration, speech text cleanup, LLM cleaning and its fallback, mocked MiniMax requests, speech for other plugins, archived chats, text splitting and MP3 joining, the disk cache (limits, eviction, concurrency), the auto-play queue, player state and seeking, and native isolation. The synthesis command above does not play any sound, but warn people before you test playback so other connected devices do not start speaking unexpectedly.

Layout: `client/` is the UI and player, `server/` holds credential storage, reply selection, text cleaning, the cache and MiniMax requests, and `shared/` has the RPC contracts. `OVERVIEW.md` is the plugin page shown inside Paseo.

## License

[MIT](LICENSE)
