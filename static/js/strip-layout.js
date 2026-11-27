// Photo strip layout, shared by the game (static/js/game.js) and the gallery (gallery/gallery.js).
// Both draw with this same code, so the gallery can recolour a strip and get the exact same layout
// from the settings saved with the photo. Needs static/js/vendor/qrcode.js for the QR code.
//
//   StripLayout.draw({photos, poses, bg, name, score, total, timestamp, logos}, assetBase)
//       -> Promise<{canvas, qrBox}>   photos = data URLs of the original snapshots
//   StripLayout.drawQr(canvas, qrBox, url)    QR with a white padding box in the reserved square
//   StripLayout.qrCanvas(url, size)           a stand-alone QR canvas (for showing on screen)
const StripLayout = (() => {
    const MAX_PHOTOS = 12;
    const BORDER = 28;
    const GAP = 16;
    const FOOTER_H = 236;
    const QR_SIZE = 196;           // the white box; the code sits inside it with a quiet zone
    const INK = "#1d1d1f";
    const SOFT_INK = "#55565b";
    const FONT = '"Segoe UI", Tahoma, Arial, sans-serif';

    // Logo keys (engine.STRIP_LOGOS) -> files in static/images
    const LOGO_FILES = { "11": "11logo.png", army: "armylogo.png", fusion: "fusionlogo.png" };

    function loadImage(src) {
        return new Promise((resolve, reject) => {
            const img = new Image();
            img.onload = () => resolve(img);
            img.onerror = () => reject(new Error("Could not load image " + String(src).slice(0, 60)));
            img.src = src;
        });
    }

    function fitText(ctx, text, maxWidth, size, weight) {
        let s = size;
        do { ctx.font = `${weight} ${s}px ${FONT}`; s -= 2; } while (s > 12 && ctx.measureText(text).width > maxWidth);
        return text;
    }

    function roundRect(ctx, x, y, w, h, r) {
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.arcTo(x + w, y, x + w, y + h, r);
        ctx.arcTo(x + w, y + h, x, y + h, r);
        ctx.arcTo(x, y + h, x, y, r);
        ctx.arcTo(x, y, x + w, y, r);
        ctx.closePath();
    }

    function formatDate(ms) {
        const d = new Date(ms);
        return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) +
            "  " + d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
    }

    async function draw(opts, assetBase = "/static/images/") {
        const photoSrcs = (opts.photos || []).slice(0, MAX_PHOTOS);
        if (!photoSrcs.length) throw new Error("No photos to draw");
        const poses = opts.poses || [];
        const logoKeys = Object.keys(LOGO_FILES).filter(k => opts.logos && opts.logos[k]);

        const photos = await Promise.all(photoSrcs.map(loadImage));
        // Logos are decoration: a missing one is skipped rather than failing the strip
        const logos = (await Promise.all(logoKeys.map(k => loadImage(assetBase + LOGO_FILES[k]).catch(() => null))))
            .filter(Boolean);

        const cols = photos.length <= 4 ? 1 : 2;
        const cellW = cols === 1 ? 640 : 460;
        const aspect = photos[0].naturalHeight / photos[0].naturalWidth || 9 / 16;
        const cellH = Math.round(cellW * aspect);
        const rows = Math.ceil(photos.length / cols);
        const width = BORDER * 2 + cols * cellW + (cols - 1) * GAP;
        const gridH = rows * cellH + (rows - 1) * GAP;
        const height = BORDER + gridH + BORDER + FOOTER_H;

        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = opts.bg || "#ffffff";
        ctx.fillRect(0, 0, width, height);

        // Photos, each with its pose name in a pill
        photos.forEach((img, i) => {
            const x = BORDER + (i % cols) * (cellW + GAP);
            const y = BORDER + Math.floor(i / cols) * (cellH + GAP);
            ctx.save();
            roundRect(ctx, x, y, cellW, cellH, 10);
            ctx.clip();
            // cover-crop into the cell
            const s = Math.max(cellW / img.naturalWidth, cellH / img.naturalHeight);
            const dw = img.naturalWidth * s, dh = img.naturalHeight * s;
            ctx.drawImage(img, x + (cellW - dw) / 2, y + (cellH - dh) / 2, dw, dh);
            ctx.restore();
            const label = poses[i];
            if (label) {
                ctx.font = `800 22px ${FONT}`;
                const w = ctx.measureText(label).width + 26;
                ctx.fillStyle = "rgba(0, 0, 0, 0.62)";
                roundRect(ctx, x + 12, y + cellH - 46, w, 34, 17);
                ctx.fill();
                ctx.fillStyle = "#ffffff";
                ctx.textBaseline = "middle";
                ctx.fillText(label, x + 25, y + cellH - 29);
            }
        });

        // Footer: text and logos on the left, the QR square on the right
        const footerTop = BORDER + gridH + BORDER;
        const qrBox = { x: width - BORDER - QR_SIZE, y: footerTop + (FOOTER_H - QR_SIZE) / 2 - BORDER / 2, size: QR_SIZE };
        const textX = BORDER + 4;
        const textW = qrBox.x - textX - 24;
        ctx.textBaseline = "alphabetic";
        ctx.fillStyle = INK;
        fitText(ctx, "STRIKEPOSE", textW, 46, 900);
        ctx.fillText("STRIKEPOSE", textX, footerTop + 34);

        const scoreText = typeof opts.score === "number"
            ? `Score ${opts.score}${typeof opts.total === "number" ? " / " + opts.total : ""}` : "";
        const line = [opts.name, scoreText].filter(Boolean).join("  •  ");
        if (line) {
            fitText(ctx, line, textW, 28, 700);
            ctx.fillText(line, textX, footerTop + 74);
        }
        ctx.fillStyle = SOFT_INK;
        ctx.font = `500 20px ${FONT}`;
        ctx.fillText(formatDate(opts.timestamp || Date.now()), textX, footerTop + 104);

        // Logos in a row, scaled to one height and shrunk together if they don't fit
        if (logos.length) {
            let h = 64;
            const widthAt = hh => logos.reduce((w, l) => w + l.naturalWidth * hh / l.naturalHeight, 0) + 16 * (logos.length - 1);
            while (h > 24 && widthAt(h) > textW) h -= 4;
            let x = textX;
            const y = footerTop + 124;
            logos.forEach(l => {
                const w = l.naturalWidth * h / l.naturalHeight;
                ctx.drawImage(l, x, y, w, h);
                x += w + 16;
            });
        }
        return { canvas, qrBox };
    }

    function drawModules(ctx, url, x, y, size) {
        const qr = qrcode(0, "M");
        qr.addData(url);
        qr.make();
        const count = qr.getModuleCount();
        const cell = size / count;
        ctx.fillStyle = "#000000";
        for (let r = 0; r < count; r++) {
            for (let c = 0; c < count; c++) {
                if (qr.isDark(r, c)) {
                    // Round outward so neighbouring modules touch with no hairline gaps
                    const x0 = Math.floor(x + c * cell), y0 = Math.floor(y + r * cell);
                    ctx.fillRect(x0, y0, Math.ceil(x + (c + 1) * cell) - x0, Math.ceil(y + (r + 1) * cell) - y0);
                }
            }
        }
    }

    function drawQr(canvas, qrBox, url) {
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#ffffff";
        roundRect(ctx, qrBox.x, qrBox.y, qrBox.size, qrBox.size, 12);
        ctx.fill();
        const pad = 14;  // quiet zone so phones can find the code
        drawModules(ctx, url, qrBox.x + pad, qrBox.y + pad, qrBox.size - pad * 2);
    }

    function qrCanvas(url, size) {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = size;
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, size, size);
        const pad = Math.round(size * 0.06);
        drawModules(ctx, url, pad, pad, size - pad * 2);
        return canvas;
    }

    return { draw, drawQr, qrCanvas, LOGO_FILES, MAX_PHOTOS };
})();
