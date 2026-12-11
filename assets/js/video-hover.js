// Video playback.
// - Home-page cards: the clip plays while the card is hovered, fading in over the photo
//   (a small ▶ badge hints at it). On touch devices it plays while the card is on screen.
// - Everywhere else: videos play (muted, looping) while they're on screen, and pause when
//   scrolled away. The controls still work for pausing, scrubbing or going fullscreen.
(function () {
  // Videos marked autoplay (featured banners, the sim-vs-real comparison) play on their own.
  var videos = document.querySelectorAll("video:not([autoplay])");
  var canHover = window.matchMedia("(hover: hover)").matches;
  var hasIO = "IntersectionObserver" in window;

  function play(v) {
    var p = v.play();
    if (p && p.catch) p.catch(function () {}); // ignore autoplay-policy rejections
  }

  videos.forEach(function (v) {
    v.addEventListener("playing", function () { v.classList.add("is-playing"); });
    v.addEventListener("pause", function () { v.classList.remove("is-playing"); });
  });

  var onScreen = [];
  videos.forEach(function (v) {
    var card = v.closest(".card");
    if (card && canHover) {
      card.addEventListener("mouseenter", function () { play(v); });
      card.addEventListener("mouseleave", function () { v.pause(); });
    } else {
      onScreen.push(v);
    }
  });

  if (!hasIO) return;
  // A video the user paused by hand stays paused until they press play again.
  var userPaused = new WeakSet();
  onScreen.forEach(function (v) {
    v.addEventListener("pause", function () {
      if (v._autoPause) { v._autoPause = false; return; } // our own pause (scrolled away)
      userPaused.add(v);
    });
    v.addEventListener("play", function () { userPaused.delete(v); });
  });
  var io = new IntersectionObserver(function (entries) {
    entries.forEach(function (e) {
      var v = e.target;
      if (e.isIntersecting) {
        if (!userPaused.has(v)) play(v);
      } else if (!v.paused) {
        v._autoPause = true; // the pause event fires later, asynchronously
        v.pause();
      }
    });
  }, { threshold: 0.5 });
  onScreen.forEach(function (v) { io.observe(v); });
})();
