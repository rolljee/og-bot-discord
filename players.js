import { EmbedBuilder } from 'discord.js';

import { UserError } from './errors.js';
import { parseNamedCommand, prettify, stripQuotes } from './utils.js';
import {
  fetchPlayers,
  fetchUniversePlanets,
  getplayerIdByname,
  getPlayerPlanetsFromUniverse,
  getPlayerData,
  mergePlanets,
} from './players.utils.js';

// Séparateur entre deux joueurs : `!ogp 282 fr Rolljee vs Darth Vader` (ou `|`).
const COMPARE_SEPARATOR = /\s+(?:vs|\|)\s+/i;
const BLANK = '\u{200b}';

function addPlanetText(universe, lang, planetObject) {
  try {
    const planet = planetObject.$;
    const [galaxy, system, position] = planet.coords.split(':');

    let str = `**[[${planet.coords}]](https://s${universe}-${lang}.ogame.gameforge.com/game/index.php?page=ingame&component=galaxy&galaxy=${galaxy}&system=${system}&position=${position})**`;

    if (planetObject.moon && planetObject.moon[0]) {
      const moon = planetObject.moon[0].$;
      str += ` 🌒 ${moon.size}`;
    }

    str += '\n';

    return str;
  } catch (error) {
    console.error(error);
    return '';
  }
}

function isSuperiorOfDiscordCharLimit(str, universe, lang, planetObject) {
  const message = str.length;
  const planet = addPlanetText(universe, lang, planetObject).length;

  return message + planet >= 1024;
}

function getMilitaryPropsName(target) {
  const types = [
    { type: 0, value: 'Global' },
    { type: 1, value: 'Economie' },
    { type: 2, value: 'Recherche' },
    { type: 3, value: 'Militaire' },
    { type: 4, value: 'Militaire Built' },
    { type: 5, value: 'Militaire Destroyed' },
    { type: 6, value: 'Militaire Lost' },
    { type: 7, value: 'Honneur' },
  ];

  return types.find(({ type }) => type === Number(target)).value;
}

function getMilitaryInformations(playerInformations) {
  let informationMessage = '';
  for (const information of playerInformations.position) {
    if ([0, 3].includes(Number(information.$.type))) {
      informationMessage += `${information._} ${getMilitaryPropsName(information.$.type)} ${prettify(information.$.score)}\n`;
      if (information.$.ships) {
        informationMessage += `Vaisseaux ${prettify(information.$.ships)}\n`;
      }
    }
  }

  return informationMessage;
}

function getMessageContent(universe, lang, playerName, playerInformations, planets) {
  const embed = new EmbedBuilder()
    .setTitle(`${playerName}: ${planets.length} planètes`)
    .setColor('#000000');

  let str = '';
  let previousGalaxy = 0;

  function addFieldText(galaxy, planetObject) {
    embed.addFields({ name: `G${previousGalaxy}`, value: str || '​' });
    str = addPlanetText(universe, lang, planetObject);
    previousGalaxy = galaxy;
  }

  for (let index = 0; index < planets.length; index++) {
    const planetObject = planets[index];
    const [galaxy] = planetObject.$.coords.split(':');

    if (index === 0) {
      previousGalaxy = galaxy;
    }

    if (isSuperiorOfDiscordCharLimit(str, universe, lang, planetObject)) {
      addFieldText(galaxy, planetObject);
    } else if (galaxy === previousGalaxy) {
      str += addPlanetText(universe, lang, planetObject);
    } else if (str) {
      addFieldText(galaxy, planetObject);
    }

    if (index === planets.length - 1) {
      embed.addFields({ name: `G${previousGalaxy}`, value: str || '​' });
    }
  }

  const informationMessage = getMilitaryInformations(playerInformations);

  embed.addFields({ name: 'Points', value: informationMessage || '​' });
  const timestamp = Number(playerInformations.lastUpdate) * 1000;
  const date = new Date(timestamp).toLocaleDateString('fr-FR');
  const time = new Date(timestamp).toLocaleTimeString('fr-FR');
  embed.addFields({ name: 'Dernière maj', value: `${date} ${time}` });

  return embed;
}

// `Rolljee vs "Darth Vader"` -> ['Rolljee', 'Darth Vader'] ; un seul nom -> [nom].
export function splitPlayerNames(name) {
  const names = name.split(COMPARE_SEPARATOR).map(stripQuotes);

  if (names.length > 2) {
    throw new UserError('On ne compare que deux joueurs à la fois : `!ogp <n°> <lang> <joueur> vs <joueur>`.');
  }
  if (names.some(n => !n)) {
    throw new UserError('Il manque un nom de joueur : `!ogp <n°> <lang> <joueur> vs <joueur>`.');
  }
  if (names.length === 2 && names[0] === names[1]) {
    throw new UserError(`Comparer \`${names[0]}\` avec lui-même n'apprendra rien à personne.`);
  }

  return names;
}

// Sans lien de galaxie : avec les URL, une colonne de 1024 caractères ne tient
// que six ou sept planètes, et l'embed entier plafonne à 6000.
export function comparePlanetLine(planetObject) {
  const moon = planetObject.moon?.[0]?.$;
  return `\`${planetObject.$.coords}\`${moon ? ` 🌒 ${moon.size}` : ''}`;
}

function groupByGalaxy(planets) {
  const galaxies = new Map();
  for (const planet of planets) {
    const galaxy = Number(planet.$.coords.split(':')[0]);
    galaxies.set(galaxy, [...(galaxies.get(galaxy) ?? []), comparePlanetLine(planet)]);
  }
  return galaxies;
}

// Deux colonnes de même longueur : chaque galaxie commence sur la même ligne
// des deux côtés, la plus courte est complétée par des lignes vides.
export function buildComparisonRows(planetsA, planetsB) {
  const a = groupByGalaxy(planetsA);
  const b = groupByGalaxy(planetsB);
  const galaxies = [...new Set([...a.keys(), ...b.keys()])].sort((x, y) => x - y);
  const left = [];
  const right = [];

  for (const galaxy of galaxies) {
    const linesA = a.get(galaxy) ?? ['—'];
    const linesB = b.get(galaxy) ?? ['—'];
    left.push(`**G${galaxy}**`);
    right.push(`**G${galaxy}**`);
    for (let i = 0; i < Math.max(linesA.length, linesB.length); i++) {
      left.push(linesA[i] ?? BLANK);
      right.push(linesB[i] ?? BLANK);
    }
  }

  return { left, right };
}

// Coupe les deux colonnes au même indice pour qu'elles restent alignées, sans
// dépasser la limite Discord de 1024 caractères par champ.
export function chunkColumns(left, right, limit = 1024) {
  const chunks = [];
  let current = { left: [], right: [] };
  const size = lines => lines.join('\n').length;

  for (let i = 0; i < left.length; i++) {
    const nextLeft = [...current.left, left[i]];
    const nextRight = [...current.right, right[i]];
    if (current.left.length && (size(nextLeft) > limit || size(nextRight) > limit)) {
      chunks.push(current);
      current = { left: [left[i]], right: [right[i]] };
    } else {
      current = { left: nextLeft, right: nextRight };
    }
  }
  if (current.left.length) {
    chunks.push(current);
  }

  return chunks.map(chunk => [chunk.left.join('\n'), chunk.right.join('\n')]);
}

function formatUpdate(timestamp) {
  return new Date(Number(timestamp) * 1000).toLocaleDateString('fr-FR');
}

export function buildComparisonEmbed(first, second) {
  const embed = new EmbedBuilder()
    .setTitle(`${first.name} vs ${second.name}`)
    .setColor('#000000');

  // Le troisième champ inline vide force le retour à la ligne : Discord en met
  // jusqu'à trois par rangée, ce qui décalerait les colonnes sans lui.
  const spacer = { name: BLANK, value: BLANK, inline: true };
  embed.addFields(
    { name: `${first.name} · ${first.planets.length} planètes`, value: getMilitaryInformations(first.info) || BLANK, inline: true },
    { name: `${second.name} · ${second.planets.length} planètes`, value: getMilitaryInformations(second.info) || BLANK, inline: true },
    spacer,
  );

  const { left, right } = buildComparisonRows(first.planets, second.planets);
  for (const [leftText, rightText] of chunkColumns(left, right)) {
    embed.addFields(
      { name: BLANK, value: leftText || BLANK, inline: true },
      { name: BLANK, value: rightText || BLANK, inline: true },
      spacer,
    );
  }

  embed.setFooter({ text: `Dernière maj : ${first.name} ${formatUpdate(first.info.lastUpdate)} · ${second.name} ${formatUpdate(second.info.lastUpdate)}` });

  return embed;
}

async function comparePlayers(universe, lang, names) {
  const server = `s${universe}-${lang}`;
  // players.xml et universe.xml ne sont téléchargés qu'une fois pour les deux.
  const [players, universePlanets] = await Promise.all([
    fetchPlayers(universe, lang),
    fetchUniversePlanets(universe, lang),
  ]);

  const found = names.map(name => players.find(player => player.$.name === name));
  const missing = names.filter((_, index) => !found[index]);
  if (missing.length) {
    throw new UserError(`Aucun joueur nommé ${missing.map(n => `\`${n}\``).join(' ni ')} sur ${server} (le nom est sensible à la casse).`);
  }

  const [first, second] = await Promise.all(found.map(async (player, index) => {
    const info = await getPlayerData(universe, lang, player.$.id);
    const fromUniverse = universePlanets.filter(planet => planet.$.player === player.$.id);
    return { name: names[index], info, planets: mergePlanets(fromUniverse, info.planets) };
  }));

  return buildComparisonEmbed(first, second);
}

export async function getPlayer(msg) {
  const { universe, lang } = parseNamedCommand(msg);
  // Découpe sur le texte brut : parseNamedCommand retire les guillemets aux deux
  // bouts, ce qui transformerait `"A" vs "B"` en `A" vs "B`.
  const names = splitPlayerNames(msg.trim().split(/\s+/).slice(3).join(' '));

  if (names.length === 2) {
    return comparePlayers(universe, lang, names);
  }

  const [playerName] = names;

  const thePlayer = await getplayerIdByname(universe, lang, playerName);
  if (!thePlayer) {
    throw new UserError(`Aucun joueur nommé \`${playerName}\` sur s${universe}-${lang} (le nom est sensible à la casse).`);
  }

  const planetsFromUniverse = await getPlayerPlanetsFromUniverse(universe, lang, thePlayer.$.id);
  const playerInformations = await getPlayerData(universe, lang, thePlayer.$.id);
  const planets = mergePlanets(planetsFromUniverse, playerInformations.planets);

  return getMessageContent(universe, lang, playerName, playerInformations, planets);
}
