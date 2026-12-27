'use strict';

const { SlashCommandBuilder } = require('discord.js');

const commands = [
  new SlashCommandBuilder()
    .setName('deobfuscate')
    .setDescription('Analyze a Lua/Luau file with a static deobfuscation engine.')
    .addStringOption((option) => option
      .setName('engine')
      .setDescription('Choose the protection family to analyze.')
      .setRequired(true)
      .addChoices(
        { name: 'WeAreDevs / Prometheus', value: 'wrd' },
        { name: 'IronVeil V1', value: 'ironveil' },
        { name: 'LuauVMP / MoonVeil V1.4.5 (experimental)', value: 'luauvmp' },
      ))
    .addAttachmentOption((option) => option
      .setName('file')
      .setDescription('Upload a .lua, .luau, or .txt source file (max 2 MB).')
      .setRequired(true)),
  new SlashCommandBuilder()
    .setName('engines')
    .setDescription('Show the static engines included in this bot.'),
].map((command) => command.toJSON());

module.exports = { commands };
