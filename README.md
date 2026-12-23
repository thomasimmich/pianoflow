# Pianoflow – The piano trainer

Paste a link to a Synthesia-style YouTube video and practise the song. The app listens through the microphone.

## Start

Needs Node 22+, `ffmpeg` and `yt-dlp` (`brew install ffmpeg yt-dlp`).

    npm install
    npm run dev

Open http://127.0.0.1:5173 in Chrome.

## How it works

1. `server/youtube.ts` fetches the picture with yt-dlp. The video is deleted after the import.
2. `server/extract/` finds the keyboard, unrolls the scrolling bars into one long strip and reads the notes from it. Bar colour decides the hand; keys lighting up are used to check the result.
3. Songs are saved as JSON in `data/songs/`.
4. `src/practice/engine.ts` runs the song: Listen, Wait for me, Play along.
5. `src/audio/noteMatcher.ts` decides whether the expected notes were just played.

## Commands

| Command | Purpose |
|---|---|
| `npm test` | All tests, including reading notes from generated videos |
| `npm run build` | Type check and build |
| `npm run extract -- video.mp4 --overlay out.png 15 40` | Convert a file without the app and draw the detected notes on real frames |

## Online version

`npm run deploy` publishes a practice-only copy to GitHub Pages (branch `gh-pages`). **It includes every song in `data/songs/`, readable by anyone.** To add or remove songs, change them locally and deploy again. Converting videos only works locally.

## Limits

- The keyboard in the video must be fully visible and must not move or zoom. Maximum length is 15 minutes.
- If only part of a keyboard is visible, the octave is a guess. Correct it on the review page.
- If both hands have the same colour, notes are split at middle C.
- If a chord contains the same note in two octaves, the microphone may not notice that the upper one is missing.
- If YouTube imports stop working, run `brew upgrade yt-dlp`, or import a video file.
- For personal use: YouTube's terms generally do not allow downloading, and arrangements may be protected by copyright.
