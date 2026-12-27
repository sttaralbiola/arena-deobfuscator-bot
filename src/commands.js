'use strict';

const { SlashCommandBuilder } = require('discord.js');

const commands = [
  new SlashCommandBuilder()
    .setName('deobfuscate')
    .setDescription('Recover source from a supported Lua/Luau protection format.')
    .addAttachmentOption((option) => option
      .setName('file')
      .setDescription('Upload a .lua, .luau, .lus, or .txt file.')
      .setRequired(true))
    .addStringOption((option) => option
      .setName('engine')
      .setDescription('Optional engine override. Automatic detection is used by default.')
      .setRequired(false)
      .addChoices(
        { name: 'Automatic detection', value: 'auto' },
        { name: 'WeAreDevs / Prometheus', value: 'wrd' },
        { name: 'IronVeil V1', value: 'ironveil' },
        { name: 'MoonVeil V1.4.5', value: 'luauvmp' },
        { name: 'Luast V1.0.x / V1.1.3 Level 1', value: 'luast' },
        { name: 'Hercules', value: 'hercules' },
        { name: 'Luraph v15 / v15.2', value: 'luraph' },
      )),
  new SlashCommandBuilder()
    .setName('engines')
    .setDescription('List supported engines and their format coverage.'),
  new SlashCommandBuilder()
    .setName('help')
    .setDescription('View command usage and service limits.'),
  new SlashCommandBuilder()
    .setName('status')
    .setDescription('View service health and runtime statistics.'),
].map((command) => command.toJSON());

module.exports = { commands };