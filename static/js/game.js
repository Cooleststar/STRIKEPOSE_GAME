// Full-screen game page: live feed, centre cards, small HUD, bottom dock, settings panel and leaderboard.
// Phases: waiting -> naming -> countdown -> playing -> finished.
document.addEventListener("DOMContentLoaded", () => {
    const $ = id => document.getElementById(id);
    const feed = $("video-feed");
    const spinner = $("spinner");
    const dim = $("dim");
    const flashCorrect = $("flash-correct");
    const flashIncorrect = $("flash-incorrect");
    const hudCountdown = $("hud-countdown");
    const hudPlaying = $("hud-playing");
    const cardWaiting = $("card-waiting");
    const cardNaming = $("card-naming");
    const cardResults = $("card-results");
    const nameInput = $("name-input");
    const nameMsg = $("name-msg");
    const beginBtn = $("begin-btn");
    const photoStrip = $("photo-strip");
    const gameBtn = $("game-btn");
    const panel = $("settings-panel");
    const form = $("settings-form");
    const focusMsg = $("focus-msg");
    const toast = $("toast");

    const READY_SECONDS = 3;  // "Get ready" countdown before the first pose

    let phase = "waiting";
    let leaderboardOn = !document.body.classList.contains("lb-off");  // settings switch, kept in sync by the poll
    let playerName = "";        // the name confirmed with Begin (this session)
    let ownRound = false;       // this screen started the running game, so it submits the score
    let awaitingStart = false;  // game started; ignore server states until it reports "playing"
    let readyTimer = null;
    let trackedPhotoCount = 0;
    let toastTimer = null;

    function showToast(message, type = "info") {
        toast.textContent = message;
        toast.className = `toast show is-${type}`;
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => toast.classList.remove("show"), 2500);
    }

    function postJson(url, body) {
        return fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body || {}),
        }).then(res => res.json().catch(() => ({})).then(data => ({ ok: res.ok, data })));
    }

    // ---------- Leaderboard ----------

    const boardWaiting = new Leaderboard.View($("lb-waiting"));
    const boardResults = new Leaderboard.View($("lb-results"));
    Leaderboard.start();
    LeaderboardAdmin.init();

    // ---------- Video feed + loading spinner ----------

    function connectFeed() {
        spinner.hidden = false;
        feed.src = "/api/vidFeed?t=" + Date.now();
    }
    // An MJPEG stream doesn't reliably fire "load", so watch for the first frame instead
    setInterval(() => { spinner.hidden = feed.naturalWidth > 0; }, 250);
    feed.addEventListener("error", () => {
        spinner.hidden = false;
        setTimeout(connectFeed, 2000);
    });
    connectFeed();

    // If the camera stops (e.g. the server restarted), go back to camera selection
    setInterval(() => {
        fetch("/api/stream_status")
            .then(res => res.json())
            .then(data => { if (!data.is_streaming) window.location.href = "/"; })
            .catch(() => {});
    }, 3000);

    // ---------- Phases ----------

    function setPhase(next) {
        phase = next;
        cardWaiting.hidden = next !== "waiting";
        cardNaming.hidden = next !== "naming";
        cardResults.hidden = next !== "finished";
        hudCountdown.hidden = next !== "countdown";
        hudPlaying.hidden = next !== "playing";
        showFlap("pose");  // 67 overlays only while playing; the poll shows them again
        PoseDemo.update(next);
        if (next !== "playing") Brainrot.arcadeStop();  // stamps TIME! only if the 67 timer had just run out
        dim.classList.toggle("active", next !== "playing" && next !== "countdown");

        const running = next === "playing" || next === "countdown";
        gameBtn.textContent = running ? "Stop Game" : next === "naming" ? "Back" : "Start Game";
        gameBtn.className = `btn btn-large ${running ? "btn-danger" : next === "naming" ? "" : "btn-primary"}`;
    }

    function setLeaderboardOn(on) {
        leaderboardOn = on;
        document.body.classList.toggle("lb-off", !on);
        if (!on && phase === "naming") setPhase("waiting");
    }

    // Start / Play: ask for a name, or (leaderboard off) go straight to the countdown
    function goToNaming() {
        if (!leaderboardOn) return startCountdown();
        setPhase("naming");
        nameInput.value = playerName;  // a new player can change it
        checkName();
        nameInput.focus();
        nameInput.select();
    }

    // ---------- Naming: live "is this name free?" check ----------

    let nameStatus = "empty";  // empty | checking | available | taken | error
    let checkSeq = 0;          // only the latest request's answer is applied
    let checkTimer = null;

    function setNameStatus(status, message = "") {
        nameStatus = status;
        nameInput.classList.toggle("is-taken", status === "taken");
        nameMsg.textContent = message;
        beginBtn.disabled = status !== "available";
    }

    function checkName() {
        clearTimeout(checkTimer);
        const seq = ++checkSeq;
        const name = nameInput.value;
        if (!Leaderboard.nameKey(name)) return setNameStatus("empty");
        // The name this player already confirmed is their own entry, not a collision
        if (playerName && Leaderboard.nameKey(name) === Leaderboard.nameKey(playerName)) {
            return setNameStatus("available");
        }
        setNameStatus("checking");
        checkTimer = setTimeout(() => {
            fetch("/leaderboard/check_name?name=" + encodeURIComponent(name))
                .then(res => res.json())
                .then(data => {
                    if (seq !== checkSeq) return;
                    if (data.available) setNameStatus("available");
                    else setNameStatus("taken", "That name is already taken - try another");
                })
                .catch(() => { if (seq === checkSeq) setNameStatus("error", "Could not reach the server"); });
        }, 300);
    }

    function begin() {
        if (phase !== "naming" || nameStatus !== "available") return;
        playerName = nameInput.value.trim().slice(0, Leaderboard.MAX_NAME_LENGTH);
        nameInput.blur();
        startCountdown();
    }

    nameInput.addEventListener("input", checkName);
    nameInput.addEventListener("keydown", e => {
        if (e.key === "Enter") { e.preventDefault(); begin(); }
    });
    beginBtn.addEventListener("click", begin);
    $("name-back-btn").addEventListener("click", () => setPhase("waiting"));

    // ---------- Countdown, then the game ----------

    function startCountdown() {
        clearResults();
        clearPhotos();
        setPhase("countdown");
        $("hud-ready-name").textContent = leaderboardOn && playerName ? `GET READY, ${playerName.toUpperCase()}` : "GET READY";
        let left = READY_SECONDS;
        $("hud-count").textContent = left;
        clearInterval(readyTimer);
        readyTimer = setInterval(() => {
            left -= 1;
            if (left > 0) return void ($("hud-count").textContent = left);
            clearInterval(readyTimer);
            $("hud-count").textContent = "GO!";
            postJson("/api/start_game")
                .then(({ data }) => {
                    if (phase !== "countdown") {  // stopped meanwhile
                        if (data.ok) postJson("/api/reset_game").catch(() => {});
                        return;
                    }
                    if (!data.ok) { showToast(data.message || "Could not start", "error"); return setPhase("waiting"); }
                    ownRound = true;
                    awaitingStart = true;
                })
                .catch(() => { showToast("Could not reach the server", "error"); setPhase("waiting"); });
        }, 1000);
    }

    function stopGame() {
        clearInterval(readyTimer);
        const wasPlaying = phase === "playing" || awaitingStart;
        ownRound = awaitingStart = false;
        setPhase("waiting");
        if (!wasPlaying) return;
        postJson("/api/reset_game")
            .then(() => { clearPhotos(); showToast("Game stopped"); })
            .catch(() => showToast("Could not reach the server", "error"));
    }

    // ---------- Results ----------

    function clearResults() {
        ["res-name", "res-score", "res-rank", "res-best"].forEach(id => { $(id).textContent = ""; });
        $("res-best").classList.remove("is-new-best");
        boardResults.setOwnName("");
    }

    function finishRound(points, total) {
        const mine = ownRound;
        ownRound = false;
        clearResults();
        $("res-score").textContent = points;
        // Retry = same player again, so it needs the leaderboard and a name confirmed on this screen
        $("retry-btn").hidden = !leaderboardOn || !playerName;
        setPhase("finished");
        if (!mine || !leaderboardOn) {  // not saved: leaderboard off, or another screen started this game
            $("res-name").textContent = "Game over";
            return;
        }
        const name = playerName;
        $("res-name").textContent = name;
        $("res-rank").textContent = "Saving…";
        postJson("/leaderboard/submit", { score: points, name })
            .then(({ ok, data }) => {
                if (!ok) throw new Error(data.message);
                // Use this response (not a fresh GET, which could still show the old board)
                Leaderboard.set(data.top);
                boardResults.setOwnName(name);
                $("res-rank").textContent = data.rank ? `Rank ${data.rank} / ${data.total}` : "";
                const best = $("res-best");
                best.textContent = data.isNewBest ? "New personal best!" : `Your best: ${data.best}`;
                best.classList.toggle("is-new-best", data.isNewBest);
            })
            .catch(err => {
                $("res-rank").textContent = "";
                $("res-best").textContent = err.message || "Could not save the score";
            });
    }

    $("start-btn").addEventListener("click", goToNaming);
    $("play-btn").addEventListener("click", goToNaming);
    $("retry-btn").addEventListener("click", startCountdown);  // same player, no naming

    gameBtn.addEventListener("click", () => {
        if (phase === "playing" || phase === "countdown") stopGame();
        else if (phase === "naming") setPhase("waiting");
        else goToNaming();
    });

    // ---------- Server game state ----------

    function flash(el) {
        el.classList.add("active");
        setTimeout(() => el.classList.remove("active"), 400);
    }

    function addPhoto(index) {
        const img = document.createElement("img");
        img.src = "/api/photo/" + index;
        img.alt = "Correct pose " + (index + 1);
        img.onload = trimPhotos;
        photoStrip.appendChild(img);  // newest on the far right
    }

    // Removes the leftmost (oldest) photos until the row fits the screen width.
    // (The row is right-aligned, so overflow is on the left where scrollWidth can't see it: add up widths instead.)
    function trimPhotos() {
        const gap = parseFloat(getComputedStyle(photoStrip).columnGap) || 0;
        const rowWidth = () => [...photoStrip.children].reduce((w, img) => w + img.offsetWidth, 0) +
            gap * Math.max(0, photoStrip.children.length - 1);
        while (photoStrip.children.length > 1 && rowWidth() > photoStrip.clientWidth) {
            photoStrip.removeChild(photoStrip.firstChild);
        }
    }
    window.addEventListener("resize", trimPhotos);

    function clearPhotos() {
        trackedPhotoCount = 0;
        photoStrip.innerHTML = "";
    }

    // 67 round overlays: big 3-2-1, then a small time pill at the top and the reps at the bottom
    function showFlap(mode, data) {
        const flapping = phase === "playing" && mode !== "pose";
        hudPlaying.hidden = phase !== "playing" || flapping;
        $("flap-ready").hidden = !(phase === "playing" && mode === "flap_ready");
        $("hud-flap-time").hidden = !(phase === "playing" && mode === "flap");
        $("flap-reps").hidden = !(phase === "playing" && mode === "flap");
        if (!flapping || !data) return;
        $("flap-ready-count").textContent = data.flap_ready_left;
        $("hud-flap-time").textContent = `${data.flap_time_left}s left`;
        $("flap-reps-count").textContent = data.flap_reps;
        $("flap-reps-target").textContent = ` / ${data.flap_target}`;
        $("flap-reps").classList.toggle("is-passed", data.flap_reps >= data.flap_target);
    }

    // ---------- Brainrot: turn changes in the game state into effects ----------

    let lastRoundsLeft = null, lastPoints = 0, streak = 0, lastFlapReps = 0;

    function resetTracking(data) {
        lastRoundsLeft = data.rounds_left;
        lastPoints = data.points;
        streak = 0;
        lastFlapReps = 0;
    }

    // Feed coordinates (0-1) -> screen pixels; the feed keeps its aspect ratio inside the window
    function feedToScreen([x, y]) {
        const r = feed.getBoundingClientRect();
        const nw = feed.naturalWidth || 16, nh = feed.naturalHeight || 9;
        const scale = Math.min(r.width / nw, r.height / nh);
        const w = nw * scale, h = nh * scale;
        return [r.left + (r.width - w) / 2 + x * w, r.top + (r.height - h) / 2 + y * h];
    }

    function trackEffects(data) {
        if (lastRoundsLeft === null) return resetTracking(data);
        if (data.rounds_left < lastRoundsLeft) {  // a round was just scored
            if (data.points > lastPoints) Brainrot.hit(++streak);
            else { streak = 0; Brainrot.miss(); }
        }
        if (data.round_mode === "flap") {
            const reps = data.flap_reps;
            if (reps > lastFlapReps) {
                Brainrot.flapReps(reps - lastFlapReps, (data.flap_wrists || []).map(feedToScreen));
                if (lastFlapReps < data.flap_target && reps >= data.flap_target) Brainrot.auraFarmed();
            }
            lastFlapReps = reps;
        } else {
            lastFlapReps = 0;
        }
        lastRoundsLeft = data.rounds_left;
        lastPoints = data.points;
    }

    function updateUI(data) {
        Brainrot.setEnabled(data.brainrot);
        PoseDemo.update(phase, data);
        if (typeof data.leaderboard_enabled === "boolean" && data.leaderboard_enabled !== leaderboardOn) {
            setLeaderboardOn(data.leaderboard_enabled);
        }
        if (data.state === "playing") {
            awaitingStart = false;
            if (phase !== "playing") { setPhase("playing"); resetTracking(data); }  // also when another screen started it
            else trackEffects(data);
            $("hud-rounds").textContent = `Left: ${data.rounds_left}`;
            $("hud-pose").textContent = `${data.next_pose.toUpperCase()}: ${data.countdown}s`;
            $("hud-points").textContent = `Points: ${data.points}`;
            showFlap(data.round_mode || "pose", data);
            if (data.round_mode === "flap") Brainrot.arcade(data);
            else Brainrot.arcadeStop();  // the flapping timer just ended (stamps TIME!) or isn't running
        } else if (phase === "playing" && !awaitingStart) {
            if (data.state === "game_over") { trackEffects(data); finishRound(data.points, data.rounds_total); }
            else { ownRound = false; setPhase("waiting"); }  // stopped from another screen
        }

        if (data.correct_pose) flash(flashCorrect);
        if (data.incorrect_pose) flash(flashIncorrect);

        if (typeof data.photo_count === "number") {
            if (data.photo_count < trackedPhotoCount) clearPhotos();
            for (let i = trackedPhotoCount; i < data.photo_count; i++) addPhoto(i);
            trackedPhotoCount = data.photo_count;
        }
    }

    // Replies are applied in the order the requests were sent, so a slow old reply can't undo a newer one
    let pollSeq = 0, appliedSeq = 0;
    setInterval(() => {
        const seq = ++pollSeq;
        fetch("/api/game_state")
            .then(res => res.json())
            .then(data => { if (seq > appliedSeq) { appliedSeq = seq; updateUI(data); } })
            .catch(() => {});
    }, 200);

    // ---------- Settings panel ----------

    function setPanel(open) {
        panel.classList.toggle("open", open);
        if (open) $("rounds").focus();
    }
    $("settings-btn").addEventListener("click", () => setPanel(!panel.classList.contains("open")));
    $("settings-close").addEventListener("click", () => setPanel(false));

    document.addEventListener("keydown", e => {
        if (e.key === "Escape") {
            if (LeaderboardAdmin.isOpen()) return LeaderboardAdmin.close();
            if (panel.classList.contains("open")) return setPanel(false);
            if (phase === "naming") return setPhase("waiting");
            return;
        }
        if (LeaderboardAdmin.isOpen()) return;
        const typing = e.target.closest("input, select, textarea");
        if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
        if (e.key === " ") {
            // Space = Start / Play. It never stops a running game by accident.
            e.preventDefault();
            if (!e.repeat && (phase === "waiting" || phase === "finished")) goToNaming();
        } else if (e.key === "s" || e.key === "S") {
            e.preventDefault();
            setPanel(!panel.classList.contains("open"));
        }
    });

    form.querySelectorAll('input[name="poses"]').forEach(cb =>
        cb.addEventListener("change", () => { $("pose-warning").hidden = true; }));
    ["cb-landmarks", "cb-bbox"].forEach(id =>
        $(id).addEventListener("change", () => { $("overlay-warning").hidden = true; }));

    let savedResolution = $("resolution").value;

    form.addEventListener("submit", e => {
        e.preventDefault();
        if (form.querySelectorAll('input[name="poses"]:checked').length < 2) {
            $("pose-warning").hidden = false;
            return;
        }
        if (!$("cb-landmarks").checked && !$("cb-bbox").checked) {
            $("overlay-warning").hidden = false;
            return;
        }
        fetch("/api/submit_settings", { method: "POST", body: new FormData(form) })
            .then(res => res.json().then(data => ({ ok: res.ok, data })))
            .then(({ ok, data }) => {
                if (!ok) return showToast(data.message || "Could not save settings", "error");
                showToast("Settings saved", "success");
                setLeaderboardOn($("cb-leaderboard").checked);
                setPanel(false);
                if ($("resolution").value !== savedResolution) {
                    savedResolution = $("resolution").value;
                    connectFeed();
                }
            })
            .catch(() => showToast("Could not reach the server", "error"));
    });

    PoseDemo.init();

    // ---------- Reset: stop the camera and go back to camera selection ----------

    function resetToSelection() {
        try {
            localStorage.removeItem("cameraSelection");
            localStorage.removeItem("cameraCustomUrl");
        } catch (e) {}
        postJson("/api/stop_stream")
            .catch(() => {})
            .finally(() => { window.location.href = "/"; });
    }
    $("dock-reset-btn").addEventListener("click", resetToSelection);

    // ---------- Keyboard shortcuts need window focus ----------

    function updateFocusMsg() { focusMsg.hidden = document.hasFocus(); }
    window.addEventListener("blur", updateFocusMsg);
    window.addEventListener("focus", updateFocusMsg);
    updateFocusMsg();

    setPhase("waiting");
});
