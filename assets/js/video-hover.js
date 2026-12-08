// Hover to play: videos play while the mouse is over them and pause when it leaves.
// Videos inside a home-page card play when the whole card is hovered, fading in over the photo.
// On touch devices (no hover), videos play while they're on screen instead.
(function () {
  // Videos marked autoplay (featured banners, the sim-vs-real comparison) play on their own.
  var videos = document.querySelectorAll("video:not([autoplay])");
  var canHover = window.matchMedia("(hover: hover)").matches;

  function play(v) {
    var p = v.play();
    if (p && p.catch) p.catch(function () {}); // ignore autoplay-policy rejections
  }

  videos.forEach(function (v) {
    v.addEventListener("playing", function () { v.classList.add("is-playing"); });
    v.addEventListener("pause", function () { v.classList.remove("is-playing"); });
  });

  if (canHover) {
    videos.forEach(function (v) {
      var target = v.closest(".card") || v;
      target.addEventListener("mouseenter", function () { play(v); });
      target.addEventListener("mouseleave", function () { v.pause(); });
    });
  } else if ("IntersectionObserver" in window) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting) play(e.target);
        else e.target.pause();
      });
    }, { threshold: 0.6 });
    videos.forEach(function (v) { io.observe(v); });
  }
})();
