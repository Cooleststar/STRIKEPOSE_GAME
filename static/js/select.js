// Camera selection page: pick a camera, start it, then go to the full-screen game page (/game).
document.addEventListener("DOMContentLoaded", () => {
    const camSelect = document.getElementById("camera-select");
    const rtspGroup = document.getElementById("rtsp-group");
    const customOption = rtspGroup.querySelector('option[value="custom"]');
    const customGroup = document.getElementById("custom-group");
    const camUrl = document.getElementById("camera-url");
    const webcamInfo = document.getElementById("webcam-info");
    const startBtn = document.getElementById("start-btn");
    const startError = document.getElementById("start-error");

    // Option values: "ip:<id>" (preset RTSP camera), "custom" (typed RTSP URL), "webcam" (first local camera)
    const store = {
        get(key) { try { return localStorage.getItem(key); } catch (e) { return null; } },
        set(key, value) { try { localStorage.setItem(key, value); } catch (e) {} },
    };

    let webcamDevice = null;  // name of the detected local camera, if any

    camUrl.value = store.get("cameraCustomUrl") || "";

    function updateFields() {
        customGroup.hidden = camSelect.value !== "custom";
        webcamInfo.hidden = camSelect.value !== "webcam";
        startError.textContent = "";
    }

    function restoreSelection(defaultValue) {
        let wanted = store.get("cameraSelection") || defaultValue;
        if (wanted.startsWith("camera:")) wanted = "webcam";  // saved by the old one-page app
        const exists = Array.from(camSelect.options).some(o => o.value === wanted);
        camSelect.value = exists ? wanted : defaultValue;
        updateFields();
    }

    // Preset RTSP cameras come from camera_config.py on the server
    fetch("/api/camera_config")
        .then(res => res.json())
        .then(cfg => {
            cfg.cameras.forEach(c => {
                const opt = document.createElement("option");
                opt.value = "ip:" + c.id;
                opt.textContent = c.label;
                rtspGroup.insertBefore(opt, customOption);
            });
            restoreSelection("ip:" + cfg.default);
        })
        .catch(() => restoreSelection("custom"));

    fetch("/api/listCameras")
        .then(res => res.json())
        .then(devices => {
            webcamDevice = devices.length ? devices[0] : null;
            webcamInfo.textContent = webcamDevice || "No camera found";
        })
        .catch(() => { webcamInfo.textContent = "No camera found"; });

    camSelect.addEventListener("change", () => {
        store.set("cameraSelection", camSelect.value);
        updateFields();
    });
    camUrl.addEventListener("input", () => store.set("cameraCustomUrl", camUrl.value.trim()));

    function fail(message) {
        startError.textContent = message;
        startBtn.disabled = false;
        startBtn.textContent = "Start";
    }

    function postJson(url, body) {
        return fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body || {}),
        }).then(res => res.json());
    }

    startBtn.addEventListener("click", async () => {
        const value = camSelect.value;
        let body;
        if (value.startsWith("ip:")) {
            body = { camera_id: value.slice(3) };
        } else if (value === "custom") {
            const url = camUrl.value.trim();
            if (!url) return fail("Enter the RTSP URL.");
            body = { stream_src: url };
        } else {
            if (!webcamDevice) return fail("No USB camera or webcam found.");
            body = { stream_src: "camera:" + webcamDevice };
        }

        store.set("cameraSelection", value);
        if (value === "custom") store.set("cameraCustomUrl", camUrl.value.trim());

        startBtn.disabled = true;
        startBtn.textContent = "Configuring camera...";
        startError.textContent = "";

        try {
            // A camera may still be running from before: stop it so the new choice is used
            const status = await fetch("/api/stream_status").then(res => res.json());
            if (status.is_streaming) await postJson("/api/stop_stream");

            const data = await postJson("/api/start_stream", body);
            if (!data.stream) return fail(data.message || "Could not start the camera.");
            window.location.href = "/game";
        } catch (e) {
            fail("Could not reach the server.");
        }
    });
});
