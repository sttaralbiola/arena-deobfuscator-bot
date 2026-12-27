'use strict';

const { SlashCommandBuilder } = require('discord.js');

const commands = [
  new SlashCommandBuilder()
    .setName('deobfuscate')
    .setDescription('Analyze a Lua/Luau source file with a static engine.')
    .addStringOption((option) => option
      .setName('engine')
      .setDescription('Select the matching protection family.')
      .setRequired(true)
      .addChoices(
        { name: 'WeAreDevs / Prometheus', value: 'wrd' },
        { name: 'IronVeil V1', value: 'ironveil' },
        { name: 'LuauVMP / MoonVeil V1.4.5 (Experimental)', value: 'luauvmp' },
      ))
    .addAttachmentOption((option) => option
      .setName('file')
      .setDescription('Upload a .lua, .luau, or .txt file (max 2 MB).')
      .setRequired(true)),
  new SlashCommandBuilder()
    .setName('engines')
    .setDescription('View supported static analysis engines.'),
  new SlashCommandBuilder()
    .setName('help')
    .setDescription('View commands, limits, and usage instructions.'),
  new SlashCommandBuilder()
    .setName('status')
    .setDescription('View the bot status and runtime statistics.'),
].map((command) => command.toJSON());

module.exports = { commands };
