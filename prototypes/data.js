// Shared project data for the design prototypes.
window.SITE = {
  name: "Bradyn Lenning",
  intro: "I am a 2024 MIT graduate working as a Robotics Engineer at Relativity Space with a passion for robotics. Here are some of my favorite projects that I have worked on. Click on a project to learn more!",
  linkedin: "https://www.linkedin.com/in/bradyn-lenning/"
};

(function () {
  var A = "../assets/projects/";
  var raw = [
    ["bipedal-robot", "Bipedal Robot", "Biped robot project that started in lab and is now personal project", "walking",
      ["walking", "sim-walking", "hardware-test"]],
    ["mit-2007", "MIT 2.007", "A robot-making class at MIT.", "final-test",
      ["final-test", "test-robot", "lift-prototype", "lifting-beaver", "lift-early-1", "lift-early-2"]],
    ["walky-boi-1", "“Walky Boi 1.0”", "Bipedal robot", "first-steps",
      ["first-steps", "early-test"]],
    ["mit-marine-robotics-team", "MIT Marine Robotics Team", "Simulation, Build process", "motor-test",
      ["motor-test", "rov-simulation", "endcap"]],
    ["walky-boi-2", "“Walky Boi 2.0”", "Arduino-based Quadruped", "walking",
      ["walking", "kilani", "startup"]],
    ["robotic-arm", "DIY Arduino-based robotic arm", "My first major Arduino project", "box-pickup",
      ["box-pickup", "playback", "3d-printed-arm", "drawing-circle"]],
    ["assorted-projects", "Assorted Random Projects", "Some fun impractical projects", "gcode",
      ["gcode", "piranha-plant", "waddle-bot", "cowbell", "eyebrow-helmet-1", "eyebrow-helmet-2"]],
    ["microfluidics", "Microfluidics", "3D Printed Molds for Microfluidics", "device",
      ["device", "channels"]],
    ["mit-seagrant", "MIT Seagrant Research", "Accepted into lab at MIT Seagrant, developing soft robotic gripper that will be used for high school underwater robotics kits.", "gripper",
      ["gripper"]]
  ];
  window.PROJECTS = raw.map(function (r, i) {
    return {
      n: i + 1,
      slug: r[0],
      title: r[1],
      blurb: r[2],
      url: "../projects/" + r[0] + ".html",
      card: A + r[0] + "/card.jpg",
      preview: A + r[0] + "/" + r[3] + ".mp4",
      clips: r[4].map(function (c) {
        return { src: A + r[0] + "/" + c + ".mp4", poster: A + r[0] + "/" + c + ".jpg" };
      })
    };
  });
})();
