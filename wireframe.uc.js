// Gecko takes a CSS animation's start time from the last refresh tick. When the window
// was idle (urlbar opened with Ctrl+L / Ctrl+T, findbar with Ctrl+F), that tick is stale
// and the opening animation is already finished on its first painted frame.
// Hold the animation at 0 and start it on a fresh tick instead.
{
  const replay = (el, isShown) => {
    const anim = el.getAnimations().find(a => a.animationName && a.animationName !== "none");
    if (!anim) return null;
    anim.pause();
    anim.currentTime = 0;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (isShown() && anim.playState === "paused") anim.play();
    }));
    return anim;
  };

  const root = document.documentElement;
  const urlbar = gURLBar;
  const urlbarShown = () => urlbar.hasAttribute("open");
  const syncUrlbarUnderlay = () => {
    const underlay = document.getElementById("zen-urlbar-underlay");
    if (!underlay || !urlbar.hasAttribute("breakout-extend")) return;
    const rect = window.windowUtils.getBoundsWithoutFlushing(urlbar);
    underlay.style.top = `${rect.top}px`;
    underlay.style.left = `${rect.left}px`;
    underlay.style.width = `${rect.width}px`;
    underlay.style.height = `${rect.height}px`;
  };
  let activeUrlbarAnim = null;
  const observer = new MutationObserver(() => {
    if (
      !urlbarShown() ||
      root.hasAttribute("zen-little-window") ||
      urlbar.hasAttribute("zen-inline-urlbar") ||
      !Services.prefs.getStringPref("wireframe.urlbar-open.effect", "")
    ) {
      activeUrlbarAnim = null;
      root.removeAttribute("wireframe-urlbar-animating");
      return;
    }
    const anim = replay(urlbar, urlbarShown);
    if (!anim) {
      activeUrlbarAnim = null;
      root.removeAttribute("wireframe-urlbar-animating");
      return;
    }
    activeUrlbarAnim = anim;
    root.setAttribute("wireframe-urlbar-animating", "true");
    anim.finished.then(() => {
      if (activeUrlbarAnim !== anim) return;
      activeUrlbarAnim = null;
      root.removeAttribute("wireframe-urlbar-animating");
      syncUrlbarUnderlay();
    }, () => {
      if (activeUrlbarAnim !== anim) return;
      activeUrlbarAnim = null;
      root.removeAttribute("wireframe-urlbar-animating");
    });
  });
  observer.observe(urlbar, { attributeFilter: ["open"] });

  const onFindbarOpen = ({ target }) => replay(target, () => !target.hidden);
  window.addEventListener("findbaropen", onFindbarOpen);

  // Mirror the selected tab's loading state onto :root as wireframe-tab-*. CSS used
  // :root:has(.tabbrowser-tab[selected][busy]) before, which re-matched every tab on
  // each load start/stop and tab switch.
  const TAB_LOADING_PREF = "wireframe.tab-loading.animation";
  const allTabAttrs = ["busy", "pendingicon", "progress", "muted"];
  const getMirroredAttrs = () => {
    const mode = Services.prefs.getStringPref(TAB_LOADING_PREF, "");
    return mode === "loadbar" || mode === "both" ? allTabAttrs : ["busy"];
  };
  let mirrored = getMirroredAttrs();
  const syncTab = () => {
    const tab = gBrowser?.selectedTab;
    if (!tab) return;
    for (const attr of mirrored) {
      const name = `wireframe-tab-${attr}`;
      const has = tab.hasAttribute(attr);
      if (root.hasAttribute(name) !== has) root.toggleAttribute(name, has);
    }
  };
  const tabObserver = new MutationObserver(syncTab);
  const onTabSelect = () => {
    tabObserver.disconnect();
    const tab = gBrowser?.selectedTab;
    if (!tab) return;
    tabObserver.observe(tab, { attributeFilter: mirrored });
    syncTab();
  };
  const tabLoadingPrefObserver = {
    observe() {
      mirrored = getMirroredAttrs();
      for (const attr of allTabAttrs) {
        if (!mirrored.includes(attr)) root.removeAttribute(`wireframe-tab-${attr}`);
      }
      onTabSelect();
    },
  };
  Services.prefs.addObserver(TAB_LOADING_PREF, tabLoadingPrefObserver);
  gBrowser.tabContainer.addEventListener("TabSelect", onTabSelect);
  onTabSelect();

  // Compact mode: Zen sets zen-compact-mode before animating when entering, but only
  // after the animation when leaving, so the attribute pair alone cannot tell the two
  // directions apart. Track when compact mode was turned on and publish which direction
  // a transition runs in, so the theme can move its compact geometry while the sidebar
  // is off-screen instead of at the start/end of the slide.
  let wasCompact = root.getAttribute("zen-compact-mode") === "true";
  let compactTurnedOnAt = 0;
  let transitionTimer;
  const clearTransitionFlags = () => {
    compactTurnedOnAt = 0;
    root.removeAttribute("wireframe-compact-entering");
    root.removeAttribute("wireframe-compact-exiting");
    clearTimeout(transitionTimer);
  };
  const compactObserver = new MutationObserver(() => {
    const compact = root.getAttribute("zen-compact-mode") === "true";
    if (compact !== wasCompact) {
      wasCompact = compact;
      compactTurnedOnAt = compact ? performance.now() : 0;
    }
    if (!root.hasAttribute("zen-compact-animating")) {
      clearTransitionFlags();
      return;
    }
    if (!compact) return;
    const entering =
      compactTurnedOnAt && performance.now() - compactTurnedOnAt < 500;
    if (entering) compactTurnedOnAt = 0;
    root.setAttribute(
      entering ? "wireframe-compact-entering" : "wireframe-compact-exiting",
      "true"
    );
    clearTimeout(transitionTimer);
    // safety net in case Zen never finishes the animation promise
    transitionTimer = setTimeout(clearTransitionFlags, 800);
  });
  compactObserver.observe(root, {
    attributeFilter: ["zen-compact-mode", "zen-compact-animating"],
  });

  window.addUnloadListener?.(() => {
    observer.disconnect();
    activeUrlbarAnim = null;
    window.removeEventListener("findbaropen", onFindbarOpen);
    Services.prefs.removeObserver(TAB_LOADING_PREF, tabLoadingPrefObserver);
    tabObserver.disconnect();
    compactObserver.disconnect();
    clearTransitionFlags();
    root.removeAttribute("wireframe-urlbar-animating");
    gBrowser.tabContainer.removeEventListener("TabSelect", onTabSelect);
    for (const attr of allTabAttrs) root.removeAttribute(`wireframe-tab-${attr}`);
  });
}
