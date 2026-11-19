# Recording New Pose Data: Step-by-Step Guide

This guide walks you through recording new examples of each pose with the IP camera. Afterwards, Claude uses the recordings to test and retrain the game's pose model.

**Time needed:** about 15 minutes to set up, then about 10 minutes per person.

**What you need:**
- this PC
- the IP camera, mounted where it will be when you play
- the camera's username and password
- at least 3 people (more is better)

**Why it matters:** the model learns "what a squat looks like" only from these recordings. The more people, positions and variety you record, the better the game will recognise poses for everyone.

---

## Quick reference (keep this open during the session)

**Open a terminal in the project folder:** in VS Code, use *Terminal → New Terminal*. The prompt should end in `STRIKEPOSE_GAME>`.

**Practice run** (not used for training):
```powershell
.\.venv\Scripts\python.exe collect_data_v2.py --person test --rounds 1 --source rtsp://192.168.1.68:554/Streaming/Channels/101 --user admin
```

**Main session** (one per person; replace `alex` with the person's name):
```powershell
.\.venv\Scripts\python.exe collect_data_v2.py --person alex --source rtsp://192.168.1.68:554/Streaming/Channels/101 --user admin
```

**Extra session for the two hardest poses** (one per person, after their main session):
```powershell
.\.venv\Scripts\python.exe collect_data_v2.py --person alex --poses 67 other --source rtsp://192.168.1.68:554/Streaming/Channels/101 --user admin
```

**T-Pose session** (for the new T-Pose; one per person, about 2 minutes). Records T-Pose plus the poses it is most easily confused with:
```powershell
.\.venv\Scripts\python.exe collect_data_v2.py --person alex --poses tpose X other stand --source rtsp://192.168.1.68:554/Streaming/Channels/101 --user admin
```
Only want T-Poses? Use `--poses tpose` instead.

Replace `admin` if your camera uses a different username. Each time, the script asks for the camera password. **Your typing is hidden, which is normal.** Type it and press Enter.

| Key | What it does |
|---|---|
| **SPACE** | Start. During a countdown: pause / continue |
| **R** | Throw away the **last** recording and do it again |
| **F** | Fullscreen on/off (handy on a TV or big screen) |
| **Q** | Quit. Everything recorded so far is kept |

| Sound | Meaning |
|---|---|
| short beep (once per second) | countdown |
| **long beep** | photo taken. You can relax now |

---

## 1. Decide before you start

### What counts as a squat?
The game will learn whatever you record as "Squat". Decide as a group:
- **Only deep squats** (thighs roughly level with the knees), or
- **Deep and half squats** (the game will then accept both).

Everyone should then squat the same way. Tell Claude what you decided (step 9).

### Who will record?
Aim for **at least 3 different people**. Different heights and body types help a lot. One extra person, or a second session on another day, makes the testing more trustworthy.

### Is everyone OK with being photographed?
The script saves a photo of every pose. The photos stay on this PC and are excluded from GitHub (see [Privacy](#privacy)).

---

## 2. Set up the room and camera

Go through this checklist before the first recording:

- [ ] **The camera is exactly where it will be when you play the game.** Same spot, height and angle. If you move it later, the recordings won't match as well.
- [ ] **The whole body is visible, head to feet,** at normal playing distance. Check that it stays visible one big step **back**, one step **closer**, and one step to **each side**.
- [ ] **Light comes from the front or side.** Avoid a bright window *behind* the person; it turns them into a silhouette.
- [ ] **Nobody else is in the camera view.** This includes the person at the PC, people walking past in the background, TV screens and mirrors.
- [ ] **There's room to move safely.** You'll need space for squats and for arms and legs spread wide.
- [ ] **The PC sound is on,** so the person posing can hear the beeps.
- [ ] **No other program is using the camera.** Stop the game if it's running (`Ctrl+C` in its terminal window). Also close any other program that streams this camera; one called `main.py` was using it today. Cameras only allow a few streams at once, and the extra load can make the video stutter.
- [ ] **Clothing:** normal clothes are fine. Clothes that show where elbows and knees are work best; long coats or very baggy clothes make joints harder to detect. Different clothes for different people or days is good.

**Tip:** if the PC screen is far from where people pose, move the window to a TV or monitor facing them and press **F** for fullscreen. Otherwise the person at the PC can call out each pose.

---

## 3. Open a terminal in the project folder

1. Open VS Code with the project. Then go to **Terminal → New Terminal**.
2. The line where you type should look like this:
   ```
   PS C:\Users\Admin\Desktop\jenas stuffs\STRIKEPOSE_GAME>
   ```
3. If it shows a different folder, type this and press Enter:
   ```powershell
   cd "C:\Users\Admin\Desktop\jenas stuffs\STRIKEPOSE_GAME"
   ```

You can paste commands into the terminal with **Ctrl+V** or a right-click.

---

## 4. Practice run (about 2 minutes)

This checks the camera connection and lets everyone see how it works. Sessions named **`test`** are never used for training or testing, so mistakes here don't matter.

1. Paste the **practice run** command from the quick reference and press Enter.
2. Type the camera password when asked, then press Enter.
3. Wait about 5–10 seconds. The terminal shows `Camera connected`, then a window opens with the camera image.
4. **Check the window:**
   - The image is **mirrored**, like a mirror. Step to your left and you move to the left side of the screen.
   - A **blue skeleton with white dots** is drawn on the person. If there's no skeleton, the camera can't see the body properly (see [Troubleshooting](#troubleshooting)).
5. Press **SPACE**. You'll record each of the 7 poses once. For each one:
   - The top of the window shows the **pose name**, a short **instruction**, and **where to stand** (yellow).
   - A big **countdown** number appears on the right. A short beep sounds each second.
   - At zero there's a **long beep**, and the photo is taken.
   - For 1.5 seconds the window shows what was captured:
     - green **SAVED** means fine.
     - red **CHECK** means there's a problem (the reason is shown); press **R** to redo it.
6. Try **R** once, to see how a redo works.
7. When it says **ALL DONE!**, press **Q**.

If the camera doesn't connect, the terminal shows a message. Look it up in [Troubleshooting](#troubleshooting).

---

## 5. The seven poses

Read this together before recording. In the window, each pose shows under its game name; the folder name is what you'll see in the data folders.

| Game name (folder) | What to do | Vary between recordings | Avoid |
|---|---|---|---|
| **Stand** (`stand`) | Stand straight, facing the camera, arms relaxed at your sides | Feet together or a little apart; arms touching the body or slightly away | Hands on hips, raised arms (those are "Pose") |
| **Squat** (`squat`) | Squat down facing the camera, and **hold still until the long beep** | Depth (as your group decided), feet width, arms forward or on knees | Moving at the beep; turning sideways |
| **X** (`X`) | Arms up and out in a V, legs wide apart, like the letter X | How high the arms are, how wide the legs are | Arms straight sideways with legs together (that's a T-Pose) |
| **T-Pose** (`tpose`) | Face the camera, arms **straight out sideways at shoulder height**, palms down, **legs together** | A little higher or lower (but still level), hands open or fists | Arms raised up in a V or legs wide apart (that's X); bent elbows; turning sideways. The script warns you (red **CHECK**) if it doesn't look like a T-pose |
| **67** (`67`) | Hands in front at belly or chest height, palms up, bouncing up and down **in turns**, the "6-7" gesture | Speed, how high the hands go | Standing still. **Start moving when the countdown shows 2 and keep going through the long beep.** The script saves the last second of movement |
| **Pose** (`other`) | **Any pose that is clearly NOT one of the others.** Be creative and never repeat yourself | See the ideas below | Anything that looks like Stand, Squat, X, 67 or T-Pose |
| **Hide** (`empty`) | **Everyone** walks completely out of the camera view before the long beep | Nothing to vary | Leaving a foot, arm or head in view; someone in the background |

**Ideas for "Pose":**
- hands on hips
- one arm up, like asking a question
- lunge
- standing on one leg
- arms crossed
- hands on head
- leaning to one side
- flexing muscles
- pointing at the camera
- a karate stance
- a superhero landing
- a "thinking" pose

"Pose" is the model's catch-all for "something else", so the more variety, the better. It is never asked for in the game, but it teaches the model what a wrong pose looks like. **No T-poses here:** the script warns you if a "Pose" recording looks like one.

**Where to stand:** each recording tells you where to stand: *centre*, *step to your LEFT*, *step to your RIGHT*, *step BACK*, or *step CLOSER*. Move about one big step. The whole body must stay on screen, so check that the skeleton reaches your feet. This teaches the model that a squat is a squat wherever you are in the room.

---

## 6. Record a session (repeat for each person)

**Roles:**
- **Operator:** sits at the PC, presses the keys, and watches each result.
- **Poser:** follows the screen or the operator's instructions.

1. **Start the main session.** Use the command from the quick reference with **the poser's name** after `--person`:
   - Use lowercase letters with no spaces, e.g. `alex`, `sam`, `kim`.
   - **Use the same name every time** the same person records, even on another day. Claude uses the names to keep each person's recordings together.
2. Type the camera password when asked.
3. The window shows **READY**. The poser takes their place, and the operator checks the skeleton covers them head to feet. Then press **SPACE**.
4. **Record 70 poses:** 10 of each, in random order. That takes about 7–8 minutes. For every recording:
   1. Read the pose name and where to stand (or the operator calls them out).
   2. Get into position and into the pose during the countdown.
   3. **Hold it until the long beep.** For **67**, keep moving through the beep.
   4. Look at the result.
5. **Press R whenever a recording is bad.** It deletes the last recording and repeats it straight away. Press R when:
   - the result shows a red **CHECK** message
   - the poser did the wrong pose, was too late, or was still moving at the beep (except 67)
   - someone else walked into view
   - part of the body was cut off at the edge of the image

   **R only removes the most recent recording.** Pressing it twice removes the last two.
6. **Breaks:** press **SPACE** during a countdown to pause, and **SPACE** again to continue.
7. When the window shows **ALL DONE!**, press **Q**. The terminal then shows a summary:
   ```
   Saved 60 recording(s) in new_data\2026-10-20_1400_alex
     Stand  (folder 'stand'): 10
     Squat  (folder 'squat'): 10
     ...
   ```
   If it says some recordings have a warning, see step 8.

**If you have to stop early,** press **Q**. Everything recorded so far is kept. To continue, run the same command again. It creates a new folder for the same person, and both folders are used.

---

## 7. Extra session: "67" and "Pose" (about 2 minutes per person)

These two poses vary the most, so they need more examples. After each person's main session, run the **extra session** command from the quick reference, with the same `--person` name. It records 10 more of each.

**"67" in particular:** start the movement early and keep going through the long beep.

---

## 8. Check your recordings (about 5 minutes)

All recordings are in the **`new_data`** folder inside the project folder. There's one folder per session, named like `2026-10-20_1400_alex`.

1. In File Explorer, open a session folder, then **`frames`**. There's one folder per pose.
2. Open each pose folder and switch to **View → Large icons**. Quickly check that every photo shows the right pose, with the whole body visible.
3. **If you find a bad photo,** you can either:
   - write down its file name and tell Claude, **or**
   - delete it **and** the files with the same name in the `landmarks` and `sequences` folders of that session.
4. Optional: open **`recordings.csv`** in Excel. The `warning` column lists every recording the script thought looked wrong.

Don't rename or move files or folders. Claude relies on the folder names.

---

## 9. Hand the data over to Claude

When you're done, tell Claude:
1. **Which sessions to use.** "All of them" is fine; `test` sessions are skipped automatically.
2. **Who recorded.** Optionally, rough heights or ages (e.g. "kim is a child"), since body size affects the model.
3. **Your squat decision:** deep only, or half squats too.
4. **Anything unusual.** For example: "the light was off in sam's session", "we moved the camera after alex", or file names of bad photos.

Claude will then:
- check the data (counts, warnings, failed detections)
- keep at least one person completely separate as a **test set**, so the model is tested on someone it has never seen
- retrain the model and compare it with the current one and the original
- test it in the running game
- report the results

---

## Troubleshooting

| What you see | What to do |
|---|---|
| `Could not open the camera: Camera rejected the login` | Wrong username or password. Run the command again and retype the password carefully. Check them by logging in at http://192.168.1.68 in a browser. Special characters like `@` are fine; the script handles them. |
| `Camera stream path not found` | The address is wrong. Copy the command from the quick reference exactly (`/Streaming/Channels/101`). |
| `No video received after 15s` | The camera isn't reachable. Check it's switched on and this PC is on the same network: does http://192.168.1.68 open in a browser? Close other programs that use the camera, then try again. |
| `python.exe is not recognized` / `cannot find path` | The terminal isn't in the project folder. Do step 3 again. |
| Window opens but there's no skeleton | The camera can't see the body. Step into the middle, make sure head to feet are visible, add light, or move closer. |
| Many red **"Some joints not clearly visible"** warnings | Feet or hands are cut off, or the light is poor. Adjust the camera or distance. Very baggy clothes can also cause it. |
| **"No body detected"** (not on Hide) | The person was out of view, too far away, or too dark. Press R. |
| **"Someone is still in view"** on Hide | Someone (or part of someone) was still visible. Check the photo, then press R. |
| `Camera image is frozen - waiting...` | A network hiccup. Wait a few seconds. If it doesn't recover, press Q and start again. |
| The video stutters or lags | Close the game and other camera programs. Close other heavy programs on the PC. |
| No beeps | Turn up the PC volume, or check which speaker is selected. |
| Window too small | Press **F** for fullscreen. To use another screen, drag the window there first. |
| The script stops with an error message | Everything recorded before the error is saved. Copy the message from the terminal for Claude and start the session again. |

---

## Privacy

- The `frames` folders contain **photos of the people who posed.**
- `new_data/` is listed in `.gitignore`, so it won't be uploaded to GitHub, even with `git add .`.
- The camera password is **never saved**: not in the files, not in `recordings.csv`, not in the logs.
- Only share the data with people who agreed to be recorded.

---

## For the curious: what gets saved

Each recording creates three files with the same name, e.g. `squat_alex_20261020-140512-123`:

| File | Contents | Used for |
|---|---|---|
| `frames/<pose>/<name>.jpg` | The camera image at the long beep. Clean: nothing drawn on it, not mirrored | Checking, and re-processing later (e.g. with a better body detector) |
| `landmarks/<pose>/<name>.npy` | The 12 body points (shoulders, elbows, wrists, hips, knees, ankles) at the long beep | Training and testing the current model (same format as the old data) |
| `sequences/<pose>/<name>.npz` | The same 12 points for every frame of the **last second** before the beep (~25 frames) | A future model that understands movement, which the 67 gesture needs |
| `recordings.csv` | One row per recording: person, pose, position, time, warning | Overview and checks |

The script records through **the same video path as the game**: the same camera connection, 1280×720 resolution and body detector. So the recordings match what the game sees when you play.

If you ever change the game's **Video Resolution** setting, record with the same value using `--resolution`, e.g. `--resolution 1920x1080`, and tell Claude. All options are listed by:
```powershell
.\.venv\Scripts\python.exe collect_data_v2.py --help
```

The old `collect_data.py` script is still there, but **don't use it** for this. It only works with a USB webcam, and it saves photos with drawings on them.
