// Players on the network: Engine DJ units heard through their StageLinq announcements, with a link
// to each player's web console. Polls only while the section is open and the tab is visible.
const section = document.getElementById("playersOnNetwork");
const list = document.getElementById("playerList");
const count = document.getElementById("playerCount");
const hint = document.getElementById("playerHint");
const menu = document.getElementById("signalMenu");
let timer = 0;

function item(player) {
  const li = document.createElement("li");
  li.className = player.player ? "player" : "player other";
  const name = document.createElement("b");
  name.textContent = player.model || player.name;
  const detail = document.createElement("span");
  detail.className = "playerDetail";
  detail.textContent = player.player ? `${player.board} · ${player.firmware}` : player.services.join(" · ");
  const address = document.createElement("code");
  address.textContent = player.address;
  li.append(name, detail, address);
  if (player.console) {
    const link = document.createElement("a");
    link.href = player.console;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = "Web console";
    link.title = `Open the EngineX web console of ${player.address}`;
    li.append(link);
  }
  return li;
}

function render({ players = [], error = "" }) {
  const decks = players.filter((p) => p.player);
  count.textContent = decks.length ? String(decks.length) : "";
  list.replaceChildren(...players.map(item));
  hint.textContent = error
    || (players.length ? "Addresses can change when a player restarts; this list follows them."
      : "No players heard yet. Players announce themselves about once a second on the network this computer is cabled to.");
}

async function refresh() {
  clearTimeout(timer);
  // The signal chain shows the deck count everywhere, so the list is kept current while visible.
  if (document.hidden) return;
  try {
    const reply = await fetch("/api/players", { cache: "no-store" });
    render(await reply.json());
  } catch {
    render({ error: "The viewer could not list the players." });
  }
  timer = setTimeout(refresh, 3000);
}

section.addEventListener("toggle", refresh);
menu.addEventListener("toggle", refresh);
document.addEventListener("visibilitychange", refresh);
