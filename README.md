# twoclocks

Lines up separately recorded podcast tracks with the recording of the call, and removes the clock drift between them. It runs in your browser: https://abhii04.github.io/twoclocks/

It is for shows where each person records their own microphone and someone also records the call.

The usual fix is to clap and line up the start. That works at the start. But no two recorders run at exactly the same speed, so the tracks keep slipping apart afterwards, and a clap cannot show you audio that a recorder dropped halfway through. twoclocks measures the timing across the whole recording and corrects both.

![Two tracks after matching. One drifts by 150 ms and lost 0.427 s of audio near the 40 minute mark, the other drifts by 302 ms.](screenshot.jpg)

The voices in the screenshot are computer generated and the drift was added on purpose, so the right answers were known.

## Use it

1. Choose the recording of the call. It needs every voice in it, but its quality does not matter much.
2. Choose each person's own recording.
3. Press **Line up tracks**, then save each one.

Each saved WAV starts and ends with the call. Put them all at zero in your editor and they stay in line. Your originals are not changed, and nothing is uploaded.

To run it from a clone you need Node 22 or newer. There is nothing to install:

```
git clone https://github.com/abhii04/twoclocks
cd twoclocks
npm start
```

Then open http://localhost:8080. `npm test` runs the tests.

## How it works

1. Both recordings are reduced to 8 kHz mono for measuring.
2. Up to 24 stretches of 40 seconds from the track are searched for in the whole call, comparing how loudness changes in eight frequency bands. Stretches that agree with each other give a rough position.
3. Around that position, 7-second windows are matched by phase-weighted cross-correlation. Each gives one offset, to a fraction of a millisecond. These are the dots in the chart.
4. A line is fitted through the dots. Its slope is the clock drift. A step in the line is lost audio, and has to be backed by several windows to count.
5. The original file is resampled along that line with a windowed-sinc filter. Missing audio becomes silence.

## How well it does

Checked on one simulated hour: two computer voices taking turns, mixed and compressed to 24 kbit/s Opus as the call, with separate tracks made by ffmpeg at slightly wrong speeds.

| | Real | Measured |
|---|---|---|
| Guest's clock | 83.3 ppm fast | 83.3 ppm fast |
| Host's clock | 41.7 ppm slow | 41.7 ppm slow |
| Host's lost audio | 0.427 s | 0.427 s |

The saved files were then compared with the undamaged voices at 88 places each. The largest error was 0.08 ms.

## Limits

- It has not been tested on recordings from two physical devices yet. If it gets yours wrong, please open an issue.
- It needs a call recording that contains every voice. Two isolated tracks with no shared sound cannot be matched.
- It follows the timing of the call. If the network made the call stutter, that ends up in the measurement, and the page warns you when the timing is loose.
- If the call recording itself lost audio, the same stretch is left out of the saved track, and the page says where.
- Matches spanning less than a minute are lined up without a drift correction.
- Only 16, 24 and 32-bit WAV files are read piece by piece. Other formats are decoded in memory at 48 kHz, which can be too much for long files on a small machine.
- Saved files are 24-bit, or 32-bit float if the input was, and cannot be larger than 4 GB.
- Tried in Chromium only.

## Licence

MIT
