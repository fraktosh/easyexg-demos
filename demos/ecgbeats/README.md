# ECGBeats

> [!CAUTION]
> **Safety: battery power only.** EasyEXG has **no isolation**. While electrodes are on a person, everything
> connected to the board must run on battery. Unplug chargers, wall adapters and mains-powered monitors.
> This is **not a medical device**. It is for research, education and entertainment only.

Pick a genre or choose **Surprise me**. ECGBeats reads your pulse for 10 seconds and offers a song with a
30-second Apple preview. Press **Play** if the browser waits for you. Voting opens once the clip starts.
**Not for me** starts a fresh reading. **Love it** makes a match and lets the clip play on. Choose **Another song**
to keep your votes in play or **Next person** to start a new visit.

A spider walks to each song. A like uncovers up to three nearby genres and sends the spider looking for more
songs. The next listener gets the bigger web.

**Nothing in this demo has been tested on a real EasyEXG board or on a person.** There is no evidence that a
heartbeat says what music someone likes. **Results** is there to find out whether adding a tempo match helps.

![ECGBeats with a simulated signal](../../media/ecgbeats.gif)

[Video](../../media/ecgbeats.mp4) with a simulated signal.

**Signal:** ECG (the electrical signal of the heart), one channel.

## Run it with the simulator

From the repository root, install once with `pip install -e .`, then run

```
exgsim --mode ecg
```

Open `demos/ecgbeats/index.html` in a browser. No web server or build is needed. The genre map works locally.
You need internet access for previews and new songs. Try the simulator buttons below the map to change the pulse.

## Run it with EasyEXG

Stop the simulator. Follow the [bridge instructions](../easyexg-bridge#with-a-real-board) to wire and flash
one board. Close JP1 for 1048× gain and set `FS` to 500. Switch everything to battery power before attaching
electrodes. See the [EasyEXG board guide](https://github.com/pieeg-club/EasyEXG).

```
python demos/easyexg-bridge/bridge.py --serial auto --mode ecg
```

Reload the page. Ask the listener first. Their pulse is visible and saved with their votes.

### Electrode placement

IN+ on the left side of the chest, IN− on the right side, REF on the lower right of the belly.

![Electrode placement for ECG](../../media/placement/ecg-lead1.svg)

## How it picks a song

The map uses the mean sound of each genre in the local catalogue. Danceability increases to the right.
Energy minus acousticness increases towards the top. Ranking each axis spreads out the names, then the page
moves them just enough to fit. The first eight come from familiar genres spaced across the map.

For neighbours, the spider compares energy, danceability, acousticness and valence. Each difference is divided
by that feature’s standard deviation across all songs. The shortest straight-line distances in these four
numbers win, even when the labels have moved apart on screen.

Each unheard song gets four scores between 0 and 1. ECGBeats adds them with these weights.

| Part | Weight | What counts |
|---|---:|---|
| Heart | 35% | The median pulse during the reading sets the tempo target. Half a beat, one beat and two beats per heartbeat all score 1. The score falls with distance in octaves. |
| Taste | 35% | Average similarity to songs liked this visit and dissimilarity to those turned down. Starts at 0.5. |
| Genre | 20% | Similarity to the chosen genre, starting at 1 for that genre or 0.5 everywhere for a surprise. Each vote here in this visit adds a 1 or 0 to that genre’s average. |
| Crowd | 10% | This genre’s (likes + 1) / (votes + 2) in this browser, using only votes of the same signal type. |

The first song stays in the chosen genre. Later picks avoid repeating the last artist when possible. After a
dislike, only the half furthest in sound from that song compete. ECGBeats draws from the best five, giving
higher scores a bigger chance.

One pick in three on average skips the heart score. Everything else stays the same. You learn which method
picked the song only after voting. Results compares the share liked in each group. It waits for 30 votes per
group and uses an approximate 95% range for the difference. Repeat listeners and changing song choices make
this a rough comparison. Votes from the older random-song experiment stay in the log and out of this comparison.

## Music and terms

- [ReccoBeats](https://reccobeats.com/) offers free API access. It supplies tempo, sound features and
  recommendations. Each like sends up to five recent liked track IDs from this visit. The spider asks for 20
  suggestions and checks up to six against Apple by title, artist and duration. Tracks marked explicit are skipped.
- The [iTunes Search API](https://developer.apple.com/library/archive/documentation/AudioVideo/Conceptual/iTuneSearchAPI/index.html)
  supplies song details, store links and previews from the US store. Apple receives search terms and song IDs.
  The page budgets 20 requests per minute and reserves six for clip lookups.
- Apple limits previews to promoting the song. Keep the linked store badge and credit beside the preview.
  Stream only. Never save or cache the audio, use it as independent entertainment or put it in a recording.
  Use silent stand-ins when recording this demo. Check Apple’s badge and usage terms before publishing.
- `songs.js` holds the starting catalogue made by `build_songs.py`. The repository’s code license does not
  grant rights to third-party music or data.

## What is stored

The browser keeps votes in `localStorage`, including the time, a visit ID, try number, song details, method,
pulse, seconds heard and whether the signal was simulated. Results, CSV downloads and **Delete these votes**
apply to the current signal type. Anyone using this browser profile can see the results. The page sends
neither ECG samples nor heart rates to the music services.

The web threads and up to 500 recent discoveries are shared across visits. Only IDs, names, genre, year and
numeric music features are saved for those songs. No clips or cover art are stored. Clear site data to reset
the whole web. Deleting votes alone leaves the music in place.

## Page options

Append options to the file address, for example `index.html?read=5&random=0`.

| Option | Meaning |
|---|---|
| `ws=ws://localhost:1616` | Signal source |
| `mains=60` | Use a 60 Hz filter instead of 50 Hz |
| `simbar=0` | Hide simulator buttons |
| `read=10` | Seconds per reading, from 3 to 60 |
| `random=0.333` | Fraction of picks without heart rate, from 0 to 1. The default is one third. |

## Known limitations

- Motion and noise can add or hide beats. See [detector measurements](../../METRICS.md).
- Tempos can be wrong, versions can differ and genres are approximate. The starter list reflects a small
  selection of artists. A new genre may have just one song.
- Discovery can stop when a service is busy. Existing songs remain eligible, but playing one still needs
  a working Apple preview. Private browsing or local file settings can prevent saving between visits.

## Test

With the [development dependencies](../../README.md#development) and Chrome installed, run
`python -m pytest demos/ecgbeats -q`. The tests use the ECG simulator, fake music services and silent clips.
They check the map at desktop and phone sizes, scoring, voting, discovery, storage and results without internet access.
