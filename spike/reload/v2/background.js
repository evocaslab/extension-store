const BUILD = "two";

chrome.runtime.onMessage.addListener((_message, _sender, reply) => {
  reply(BUILD);
});
