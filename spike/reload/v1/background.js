const BUILD = "one";

chrome.runtime.onMessage.addListener((_message, _sender, reply) => {
  reply(BUILD);
});
