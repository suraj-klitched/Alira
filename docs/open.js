(function () {
  var LOGO_PAL = {
    spatial:   {bg1:"#0b1020",bg2:"#141826",gc:"#38bdf8",gw:"#f59e0b",c1:"#4338ca",c2:"#38bdf8",c3:"#fde68a",w1:"#d97706",w2:"#fbbf24",w3:"#fef3c7",k1:"#fffbeb",k2:"#fcd34d",k3:"#d97706"},
    bento:     {bg1:"#0c1018",bg2:"#182030",gc:"#38bdf8",gw:"#94a3b8",c1:"#0369a1",c2:"#38bdf8",c3:"#e0f2fe",w1:"#475569",w2:"#94a3b8",w3:"#f8fafc",k1:"#ffffff",k2:"#7dd3fc",k3:"#0284c7"},
    liquid:    {bg1:"#0a1026",bg2:"#231842",gc:"#38bdf8",gw:"#e879f9",c1:"#4f46e5",c2:"#38bdf8",c3:"#e0e7ff",w1:"#9333ea",w2:"#c084fc",w3:"#fae8ff",k1:"#ffffff",k2:"#e879f9",k3:"#7c3aed"},
    wabisabi:  {bg1:"#1a1714",bg2:"#2a241e",gc:"#84a98c",gw:"#d4a373",c1:"#3f5e4d",c2:"#84a98c",c3:"#e9edc9",w1:"#9c5d2c",w2:"#d4a373",w3:"#faedcd",k1:"#fefae0",k2:"#e0b07b",k3:"#9c5d2c"},
    swiss:     {bg1:"#0e0e0e",bg2:"#1c1c1c",gc:"#a1a1aa",gw:"#ff3b30",c1:"#52525b",c2:"#e4e4e7",c3:"#ffffff",w1:"#b91c1c",w2:"#ff3b30",w3:"#fecaca",k1:"#ffffff",k2:"#ff3b30",k3:"#991b1b"},
    clay:      {bg1:"#1a1f2e",bg2:"#262e45",gc:"#818cf8",gw:"#fb7185",c1:"#4338ca",c2:"#818cf8",c3:"#e0e7ff",w1:"#be123c",w2:"#fb7185",w3:"#ffe4e6",k1:"#fff1f2",k2:"#fda4af",k3:"#e11d48"},
    brutal:    {bg1:"#111111",bg2:"#1e1e1e",gc:"#ffffff",gw:"#facc15",c1:"#52525b",c2:"#f4f4f5",c3:"#ffffff",w1:"#ca8a04",w2:"#facc15",w3:"#fef9c3",k1:"#ffffff",k2:"#facc15",k3:"#a16207"},
    frutiger:  {bg1:"#062a42",bg2:"#0b4f6c",gc:"#38bdf8",gw:"#34d399",c1:"#0284c7",c2:"#38bdf8",c3:"#e0f2fe",w1:"#059669",w2:"#34d399",w3:"#d1fae5",k1:"#ffffff",k2:"#7dd3fc",k3:"#0284c7"},
    terminal:  {bg1:"#040a06",bg2:"#071c10",gc:"#06b6d4",gw:"#4ade80",c1:"#0f766e",c2:"#14b8a6",c3:"#a7f3d0",w1:"#15803d",w2:"#4ade80",w3:"#ecfccb",k1:"#f7fee7",k2:"#86efac",k3:"#16a34a"},
    synthwave: {bg1:"#140824",bg2:"#2b0b42",gc:"#22d3ee",gw:"#f43f5e",c1:"#2563eb",c2:"#22d3ee",c3:"#cffafe",w1:"#be123c",w2:"#f43f5e",w3:"#ffe4e6",k1:"#fff1f2",k2:"#fb7185",k3:"#e11d48"},
    nordic:    {bg1:"#111821",bg2:"#1e2936",gc:"#7dd3fc",gw:"#f8fafc",c1:"#1e40af",c2:"#38bdf8",c3:"#e0f2fe",w1:"#64748b",w2:"#cbd5e1",w3:"#ffffff",k1:"#ffffff",k2:"#bae6fd",k3:"#0284c7"},
    stealth:   {bg1:"#000000",bg2:"#121215",gc:"#71717a",gw:"#e4e4e7",c1:"#27272a",c2:"#71717a",c3:"#d4d4d8",w1:"#52525b",w2:"#d4d4d8",w3:"#ffffff",k1:"#ffffff",k2:"#e4e4e7",k3:"#71717a"}
  };

  var SKINS = [
    { id: "spatial", name: "Spatial UI" }, { id: "bento", name: "Bento Grid" },
    { id: "liquid", name: "Liquid Glass" }, { id: "wabisabi", name: "Wabi-Sabi" },
    { id: "swiss", name: "Swiss" }, { id: "clay", name: "Clay" },
    { id: "brutal", name: "Brutal" }, { id: "frutiger", name: "Frutiger" },
    { id: "terminal", name: "Terminal" }, { id: "synthwave", name: "Synthwave" },
    { id: "nordic", name: "Nordic" }, { id: "stealth", name: "Stealth" }
  ];

  var ACCENTS = [
    { id: "amber", name: "Amber", hex: "#f59e0b", oklch: "oklch(0.77 0.17 70)", start: "oklch(0.81 0.17 76)", end: "oklch(0.67 0.17 60)", glow: "oklch(0.77 0.17 70 / 0.28)", on: "#0b0f17" },
    { id: "cyan", name: "Cyan", hex: "#38bdf8", oklch: "oklch(0.76 0.14 220)", start: "oklch(0.80 0.14 216)", end: "oklch(0.64 0.15 230)", glow: "oklch(0.76 0.14 220 / 0.28)", on: "#06131c" },
    { id: "violet", name: "Violet", hex: "#a855f7", oklch: "oklch(0.67 0.21 296)", start: "oklch(0.72 0.20 296)", end: "oklch(0.55 0.22 290)", glow: "oklch(0.67 0.21 296 / 0.28)", on: "#ffffff" },
    { id: "rose", name: "Rose", hex: "#fb7185", oklch: "oklch(0.70 0.19 14)", start: "oklch(0.74 0.18 16)", end: "oklch(0.58 0.22 8)", glow: "oklch(0.70 0.19 14 / 0.28)", on: "#ffffff" },
    { id: "emerald", name: "Emerald", hex: "#10b981", oklch: "oklch(0.72 0.17 160)", start: "oklch(0.76 0.16 158)", end: "oklch(0.59 0.17 164)", glow: "oklch(0.72 0.17 160 / 0.28)", on: "#041a12" },
    { id: "crimson", name: "Crimson", hex: "#ef4444", oklch: "oklch(0.64 0.23 26)", start: "oklch(0.68 0.22 28)", end: "oklch(0.54 0.22 24)", glow: "oklch(0.64 0.23 26 / 0.28)", on: "#ffffff" },
    { id: "indigo", name: "Indigo", hex: "#6366f1", oklch: "oklch(0.61 0.20 266)", start: "oklch(0.67 0.19 264)", end: "oklch(0.51 0.21 268)", glow: "oklch(0.61 0.20 266 / 0.28)", on: "#ffffff" },
    { id: "pearl", name: "Pearl", hex: "#cbd5e1", oklch: "oklch(0.86 0.01 250)", start: "oklch(0.92 0.01 250)", end: "oklch(0.72 0.02 250)", glow: "oklch(0.86 0.01 250 / 0.24)", on: "#09090b" }
  ];

  var root = document.documentElement;
  var reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var curSkin = "spatial";
  var curTheme = "dark";
  var curAccent = "";
  var mouseTilt = { rx: 0, ry: 0 };

  function pulseEl(el) {
    if (!el) return;
    el.classList.remove("is-pulsing");
    void el.offsetWidth;
    el.classList.add("is-pulsing");
  }

  function decodeText(el, target) {
    if (!el || reduceMotion) { if (el) el.textContent = target; return; }
    var chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#@$%";
    var frame = 0, total = 10;
    var iv = setInterval(function () {
      frame++;
      var out = "";
      var lockCount = Math.floor((frame / total) * target.length);
      for (var i = 0; i < target.length; i++) {
        out += (i < lockCount || target[i] === " ") ? target[i] : chars[Math.floor(Math.random() * chars.length)];
      }
      el.textContent = out;
      if (frame >= total) { clearInterval(iv); el.textContent = target; }
    }, 24);
  }

  function updateBrandLogo() {
    var p = LOGO_PAL[curSkin] || LOGO_PAL.spatial;
    var accDot = ACCENTS.find(function (a) { return a.id === curAccent; });
    var warm2 = accDot ? accDot.hex : p.w2;
    var glow = accDot ? accDot.hex : p.gw;
    function setStop(id, col) { var el = document.getElementById(id); if (el) el.setAttribute("stop-color", col); }
    setStop("al-bg-1", p.bg1); setStop("al-bg-2", p.bg2);
    setStop("al-gc-1", p.gc); setStop("al-gc-2", p.gc);
    setStop("al-gw-1", glow); setStop("al-gw-2", glow);
    setStop("al-c-1", p.c1); setStop("al-c-2", p.c2); setStop("al-c-3", p.c3);
    setStop("al-w-1", p.w1); setStop("al-w-2", warm2); setStop("al-w-3", p.w3);
    setStop("al-m-1", p.c1); setStop("al-m-2", p.c2); setStop("al-m-3", warm2);
    setStop("al-k-1", p.k1); setStop("al-k-2", accDot ? accDot.hex : p.k2); setStop("al-k-3", p.k3);
    setStop("al-h-1", accDot ? accDot.hex : p.k2); setStop("al-h-2", accDot ? accDot.hex : p.k2);
  }

  function applyAccent(id) {
    curAccent = id;
    var vars = ["--accent-solid", "--accent-start", "--accent-end", "--accent-glow", "--text-on-accent"];
    var dot = ACCENTS.find(function (a) { return a.id === id; });
    if (!dot) { vars.forEach(function (v) { root.style.removeProperty(v); }); }
    else {
      root.style.setProperty("--accent-solid", dot.oklch);
      root.style.setProperty("--accent-start", dot.start);
      root.style.setProperty("--accent-end", dot.end);
      root.style.setProperty("--accent-glow", dot.glow);
      root.style.setProperty("--text-on-accent", dot.on);
    }
    document.querySelectorAll(".dot-btn").forEach(function (b) { b.classList.toggle("active", b.dataset.accent === id); });
    updateBrandLogo();
  }

  function applySkin(id) {
    curSkin = id;
    root.setAttribute("data-skin", id);
    document.querySelectorAll(".skin-chip").forEach(function (b) { b.classList.toggle("active", b.dataset.skin === id); });
    var s = SKINS.find(function (x) { return x.id === id; });
    var lbl = document.getElementById("active-skin-label");
    if (lbl && s) decodeText(lbl, s.name);
    updateBrandLogo();
  }

  function toggleTheme(ev) {
    var btn = ev.currentTarget;
    var rect = btn.getBoundingClientRect();
    root.style.setProperty("--wipe-x", Math.round(rect.left + rect.width / 2) + "px");
    root.style.setProperty("--wipe-y", Math.round(rect.top + rect.height / 2) + "px");
    var commit = function () {
      curTheme = curTheme === "dark" ? "light" : "dark";
      root.setAttribute("data-theme", curTheme);
      var lbl = document.getElementById("mode-btn-label");
      if (lbl) lbl.textContent = curTheme === "dark" ? "Light" : "Dark";
    };
    pulseEl(btn);
    if (!reduceMotion && typeof document.startViewTransition === "function") {
      root.classList.add("v3-theme-wiping");
      var vt = document.startViewTransition(commit);
      Promise.resolve(vt && vt.finished).catch(function () {}).finally(function () {
        root.classList.remove("v3-theme-wiping");
      });
    } else {
      commit();
    }
  }

  function makeTicks() {
    var svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("width", "12"); svg.setAttribute("height", "12"); svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none"); svg.setAttribute("stroke", "currentColor"); svg.setAttribute("stroke-width", "2.6");
    svg.setAttribute("stroke-linecap", "round"); svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("class", "check-svg");
    var p1 = document.createElementNS("http://www.w3.org/2000/svg", "path"); p1.setAttribute("d", "M2 13l4.5 4.5L15 7");
    var p2 = document.createElementNS("http://www.w3.org/2000/svg", "path"); p2.setAttribute("d", "M9 14l4 3.5L22 7");
    svg.appendChild(p1); svg.appendChild(p2);
    return svg;
  }

  function makeTapRevealDemo(label, hiddenText) {
    var vo = document.createElement("div");
    vo.className = "vo-card";
    var voTop = document.createElement("div");
    voTop.className = "vo-top";
    var voL = document.createElement("span"); voL.textContent = label;
    var voR = document.createElement("span"); voR.textContent = "Tap to view";
    voTop.appendChild(voL); voTop.appendChild(voR);
    var voBlur = document.createElement("div"); voBlur.className = "vo-blur"; voBlur.textContent = hiddenText;
    vo.appendChild(voTop); vo.appendChild(voBlur);
    vo.addEventListener("click", function () {
      var open = vo.classList.toggle("is-revealed");
      voR.textContent = open ? "Hide" : "Tap to view";
      voR.classList.toggle("vo-hide-pill", open);
    });
    return vo;
  }

  function renderPreview() {
    var stage = document.getElementById("preview-stream");
    if (!stage) return;
    stage.textContent = "";

    var f1 = document.createElement("div"); f1.className = "bubble in"; f1.textContent = "Watch night starts in 2! Ready in the room.";
    var f2 = document.createElement("div"); f2.className = "bubble out";
    var wv = document.createElement("span"); wv.className = "voice-wave";
    for (var k = 0; k < 5; k++) { var bar = document.createElement("span"); bar.style.height = (6 + (k % 3) * 4) + "px"; wv.appendChild(bar); }
    f2.appendChild(wv);
    f2.appendChild(document.createTextNode("0:12 Voice Note"));
    var metaF = document.createElement("span"); metaF.className = "bubble-meta"; metaF.appendChild(makeTicks());
    f2.appendChild(metaF);

    var wt = document.createElement("div"); wt.className = "watch-teaser";
    var wtRow = document.createElement("div"); wtRow.style.display = "flex"; wtRow.style.justifyContent = "space-between"; wtRow.style.alignItems = "center";
    var wtTitle = document.createElement("strong"); wtTitle.textContent = "Watch Together · Synced";
    var wtTag = document.createElement("span"); wtTag.className = "mono"; wtTag.style.color = "var(--accent-solid)"; wtTag.style.fontWeight = "800"; wtTag.textContent = "LIVE";
    wtRow.appendChild(wtTitle); wtRow.appendChild(wtTag);
    var wtSub = document.createElement("div"); wtSub.style.color = "var(--text-secondary)"; wtSub.style.fontSize = "0.69rem"; wtSub.textContent = "YouTube · Direct Media · Jellyfin";
    var barEl = document.createElement("div"); barEl.className = "watch-bar";
    var fill = document.createElement("div"); fill.className = "watch-bar-fill";
    barEl.appendChild(fill);
    wt.appendChild(wtRow); wt.appendChild(wtSub); wt.appendChild(barEl);

    var nn = document.createElement("div"); nn.className = "neon-stroke-box";
    var neonSvg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    neonSvg.setAttribute("width", "76"); neonSvg.setAttribute("height", "20"); neonSvg.setAttribute("viewBox", "0 0 76 20");
    var nPath = document.createElementNS("http://www.w3.org/2000/svg", "path");
    nPath.setAttribute("d", "M3 15 C 16 2, 28 18, 42 7 C 54 -1, 64 16, 73 6");
    nPath.setAttribute("fill", "none"); nPath.setAttribute("stroke", "var(--accent-solid)"); nPath.setAttribute("stroke-width", "2.6"); nPath.setAttribute("stroke-linecap", "round");
    neonSvg.appendChild(nPath);
    var ns = document.createElement("span"); ns.style.color = "var(--text-secondary)"; ns.textContent = "Neon Trace · 1:1";
    nn.appendChild(neonSvg); nn.appendChild(ns);

    var blurDemo = makeTapRevealDemo("Spoiler · Tap", "Auto-blurred until tapped — tap Hide anytime");
    stage.appendChild(f1); stage.appendChild(f2); stage.appendChild(wt); stage.appendChild(nn); stage.appendChild(blurDemo);
  }

  function renderCheckmarkBtn(btn, labelText) {
    btn.textContent = "";
    var svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("width", "14"); svg.setAttribute("height", "14"); svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none"); svg.setAttribute("stroke", "currentColor"); svg.setAttribute("stroke-width", "2.6");
    svg.setAttribute("stroke-linecap", "round"); svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("class", "check-svg");
    var path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", "M4 12.5l5.2 5.2L20 7");
    svg.appendChild(path);
    btn.appendChild(svg);
    btn.appendChild(document.createTextNode(" " + labelText));
  }

  /* Scroll-Driven Logo Docking & 3D Phone Scrub (mirrors /home 1:1) */
  function wireScrollLayers() {
    var topnav = document.getElementById("topnav");
    var heroBand = document.getElementById("hero-band");
    var heroInner = document.getElementById("hero-inner");
    var heroSlot = document.getElementById("hero-emblem-slot");
    var navSlot = document.getElementById("nav-logo-slot");
    var flyer = document.getElementById("hero-emblem-flyer");
    var emblem3d = document.getElementById("hero-emblem-3d");
    var scrubBand = document.getElementById("preview");
    var phoneFrame = document.getElementById("phone-frame");
    var ticking = false;
    var dockGeom = null;

    function clamp01(v) { return Math.max(0, Math.min(1, v)); }

    function measureDock() {
      if (!heroSlot || !navSlot || !flyer) return;
      var sy = window.scrollY || 0;
      var sr = heroSlot.getBoundingClientRect();
      var nr = navSlot.getBoundingClientRect();
      var flyerSize = window.innerWidth <= 900 ? 96 : 124;
      var hp = reduceMotion ? 0 : clamp01(sy / ((window.innerHeight || 800) * 0.85));
      var tyUndo = hp * -52;
      dockGeom = {
        startCx: sr.left + sr.width / 2,
        startDocCy: (sr.top - tyUndo) + sy + sr.height / 2,
        startSize: flyerSize,
        endCx: nr.left + nr.width / 2,
        endCy: nr.top + nr.height / 2,
        endSize: nr.width || 28
      };
    }

    function update() {
      ticking = false;
      var sy = window.scrollY || 0;
      var vh = window.innerHeight || 800;
      root.style.setProperty("--scroll-y", String(Math.round(sy)));

      if (!dockGeom) measureDock();
      var dockProgress = 0;

      if (dockGeom && flyer) {
        var dist = Math.max(90, dockGeom.startDocCy - dockGeom.endCy);
        dockProgress = clamp01(sy / dist);
        var easeS = dockProgress * dockProgress * (3 - 2 * dockProgress);
        var cx = dockGeom.startCx + (dockGeom.endCx - dockGeom.startCx) * easeS;
        var cy = Math.max(dockGeom.endCy, dockGeom.startDocCy - sy);
        var sc = 1 + ((dockGeom.endSize / dockGeom.startSize) - 1) * easeS;
        var half = dockGeom.startSize / 2;
        flyer.style.transform = "translate3d(" + (cx - half).toFixed(2) + "px," + (cy - half).toFixed(2) + "px,0) scale(" + sc.toFixed(4) + ")";
        if (emblem3d) {
          var rad = (window.innerWidth <= 900 ? 24 : 30) + (((8 / (dockGeom.endSize / dockGeom.startSize)) - (window.innerWidth <= 900 ? 24 : 30)) * easeS);
          emblem3d.style.borderRadius = rad.toFixed(1) + "px";
          emblem3d.style.boxShadow = dockProgress > 0.85
            ? "0 6px 20px rgba(0,0,0,0.28), 0 0 18px var(--accent-glow)"
            : "0 24px 60px rgba(0,0,0,0.48), 0 0 42px var(--accent-glow)";
          if (dockProgress > 0.5) {
            emblem3d.style.setProperty("--em-rx", "0deg");
            emblem3d.style.setProperty("--em-ry", "0deg");
          }
        }
        if (heroSlot) {
          heroSlot.style.opacity = String(Math.max(0, 1 - dockProgress * 5.5).toFixed(3));
        }
      }

      if (topnav) {
        topnav.classList.toggle("is-scrolled", sy > 36);
        topnav.classList.toggle("is-docked", dockProgress >= 0.78);
      }

      if (!reduceMotion && heroBand && heroInner) {
        var hp = clamp01(sy / (vh * 0.85));
        heroInner.style.setProperty("--hero-ty", (hp * -52).toFixed(1) + "px");
        heroInner.style.setProperty("--hero-s", (1 - hp * 0.08).toFixed(3));
        heroInner.style.setProperty("--hero-o", (1 - hp * 1.15).toFixed(3));
      }

      if (!reduceMotion && scrubBand && phoneFrame) {
        var r = scrubBand.getBoundingClientRect();
        var mobile = window.innerWidth <= 900;
        var raw = (vh - r.top) / (vh * 1.05);
        var p = clamp01(raw);
        var ease = 1 - Math.pow(1 - p, 3);
        var startRx = mobile ? 14 : 18;
        var startRy = mobile ? -5 : -12;
        var startTy = mobile ? 34 : 52;
        var startS = mobile ? 0.91 : 0.89;
        var rx = (startRx * (1 - ease)) + mouseTilt.ry;
        var ry = (startRy * (1 - ease)) + mouseTilt.rx;
        var ty = startTy * (1 - ease);
        var sc = startS + (1 - startS) * ease;
        phoneFrame.style.setProperty("--p-rx", rx.toFixed(2) + "deg");
        phoneFrame.style.setProperty("--p-ry", ry.toFixed(2) + "deg");
        phoneFrame.style.setProperty("--p-ty", ty.toFixed(1) + "px");
        phoneFrame.style.setProperty("--p-s", sc.toFixed(3));
      }
    }

    function requestUpdate() {
      if (!ticking) {
        ticking = true;
        requestAnimationFrame(update);
      }
    }

    window.addEventListener("scroll", requestUpdate, { passive: true });
    window.addEventListener("resize", function () { dockGeom = null; requestUpdate(); }, { passive: true });
    window.addEventListener("load", function () { dockGeom = null; update(); });
    measureDock();
    update();

    var fine = window.matchMedia && window.matchMedia("(pointer: fine)").matches;
    if (fine && !reduceMotion) {
      if (heroBand && emblem3d) {
        heroBand.addEventListener("mousemove", function (ev) {
          var r = heroBand.getBoundingClientRect();
          var nx = ((ev.clientX - r.left) / r.width) - 0.5;
          var ny = ((ev.clientY - r.top) / r.height) - 0.5;
          emblem3d.style.setProperty("--em-rx", (nx * 18).toFixed(2) + "deg");
          emblem3d.style.setProperty("--em-ry", (-ny * 16).toFixed(2) + "deg");
        });
        heroBand.addEventListener("mouseleave", function () {
          emblem3d.style.setProperty("--em-rx", "0deg");
          emblem3d.style.setProperty("--em-ry", "0deg");
        });
      }
      var stage = document.getElementById("phone-stage");
      if (stage && phoneFrame) {
        stage.addEventListener("mousemove", function (ev) {
          var r = stage.getBoundingClientRect();
          var nx = ((ev.clientX - r.left) / r.width) - 0.5;
          var ny = ((ev.clientY - r.top) / r.height) - 0.5;
          mouseTilt.rx = nx * 14;
          mouseTilt.ry = -ny * 12;
          requestUpdate();
        });
        stage.addEventListener("mouseleave", function () {
          mouseTilt.rx = 0;
          mouseTilt.ry = 0;
          requestUpdate();
        });
      }
    }

    var reveals = document.querySelectorAll(".reveal-fade");
    if (typeof IntersectionObserver !== "undefined" && !reduceMotion) {
      var io = new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) {
            entry.target.classList.add("is-visible");
            io.unobserve(entry.target);
          }
        });
      }, { threshold: 0.14 });
      reveals.forEach(function (el) { io.observe(el); });
    } else {
      reveals.forEach(function (el) { el.classList.add("is-visible"); });
    }
  }

  function buildControls() {
    var skinWrap = document.getElementById("skin-chips");
    if (skinWrap) {
      SKINS.forEach(function (s) {
        var b = document.createElement("button");
        b.type = "button";
        b.className = "skin-chip" + (s.id === curSkin ? " active" : "");
        b.dataset.skin = s.id;
        b.textContent = s.name;
        b.addEventListener("click", function () { applySkin(s.id); });
        skinWrap.appendChild(b);
      });
    }
    var dotWrap = document.getElementById("accent-dots");
    if (dotWrap) {
      ACCENTS.forEach(function (a) {
        var b = document.createElement("button");
        b.type = "button";
        b.className = "dot-btn";
        b.dataset.accent = a.id;
        b.title = a.name;
        b.style.background = a.hex;
        b.addEventListener("click", function () { applyAccent(curAccent === a.id ? "" : a.id); });
        dotWrap.appendChild(b);
      });
    }
    var modeBtn = document.getElementById("mode-toggle-btn");
    if (modeBtn) modeBtn.addEventListener("click", toggleTheme);

    document.querySelectorAll(".copy-btn[data-copy-target]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var target = document.getElementById(btn.dataset.copyTarget);
        var txt = target ? target.textContent.trim() : "";
        if (!txt || !navigator.clipboard) return;
        navigator.clipboard.writeText(txt).then(function () {
          renderCheckmarkBtn(btn, "Copied");
          setTimeout(function () { btn.textContent = "Copy"; }, 1800);
        }).catch(function () {});
      });
    });
  }

  buildControls();
  updateBrandLogo();
  renderPreview();
  wireScrollLayers();
  var heroWord = document.getElementById("hero-decode-word");
  if (heroWord) decodeText(heroWord, "Under your roof.");
})();
