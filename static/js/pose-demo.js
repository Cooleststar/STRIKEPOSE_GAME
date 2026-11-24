// Pose demonstration card, top-right during each round (switch in Settings: "Show pose demo").
// Photos are files in static/pose_demos/ (see pose_demos.py for the names), listed by GET /api/pose_demos.
// A pose without a photo (and Hide, which never has one) gets a drawn card with an emoji and an instruction.
const PoseDemo = (() => {
    const $ = id => document.getElementById(id);
    const EMOJI = { "X": "❌", "Stand": "🧍", "Squat": "🏋️", "T-Pose": "✈️", "67": "🙌", "Hide": "🙈" };
    const FLAP_MS = 400;  // 67: switch between the arms-up and arms-down photos

    let info = { pose_slugs: {}, instructions: {} };
    let available = {};   // slug -> "file name?v=version"
    let enabled = true;
    let current = null;   // pose currently shown
    let flapTimer = null;

    const src = slug => `/static/pose_demos/${available[slug]}`;

    function stopFlap() {
        clearInterval(flapTimer);
        flapTimer = null;
    }

    function render(pose) {
        stopFlap();
        const slugs = (info.pose_slugs[pose] || []).filter(slug => slug in available);
        const img = $("pose-demo-img");
        $("pose-demo-name").textContent = pose;
        img.hidden = slugs.length === 0;
        $("pose-demo-fallback").hidden = slugs.length > 0;
        if (slugs.length === 0) {
            $("pose-demo-emoji").textContent = EMOJI[pose] || "🤸";
            $("pose-demo-text").textContent = info.instructions[pose] || "";
            return;
        }
        let i = 0;
        img.src = src(slugs[0]);
        img.alt = `How to do ${pose}`;
        if (slugs.length > 1) {
            flapTimer = setInterval(() => { i = (i + 1) % slugs.length; img.src = src(slugs[i]); }, FLAP_MS);
        }
    }

    // Called with every game state poll (and on phase changes, without data)
    function update(phase, data) {
        if (data && typeof data.show_pose_demo === "boolean") enabled = data.show_pose_demo;
        const visible = enabled && phase === "playing" && data && data.state === "playing";
        $("pose-demo").hidden = !visible;
        if (!visible) {
            stopFlap();
            current = null;
            return;
        }
        if (data.next_pose !== current) {
            current = data.next_pose;
            render(current);
        }
    }

    function init() {
        try { info = JSON.parse($("pose-demo-info").textContent); } catch (e) {}
        fetch("/api/pose_demos").then(res => res.json()).then(data => {
            available = data.available || {};
            Object.keys(available).forEach(slug => { new Image().src = src(slug); });  // preload: no flicker mid-round
            current = null;
        }).catch(() => {});
    }

    return { init, update };
})();
