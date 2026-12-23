const BUILD = "two";

async function show() {
  const background = await chrome.runtime.sendMessage("build");
  document.getElementById("state").textContent = [
    `manifest ${chrome.runtime.getManifest().version}`,
    `popup ${BUILD}`,
    `background ${background}`,
  ].join("\n");
}

document.getElementById("reload").addEventListener("click", () => chrome.runtime.reload());
void show();
