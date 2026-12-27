'use strict';

const http = require('node:http');
const { Client, GatewayIntentBits, AttachmentBuilder } = require('discord.js');
const { commands } = require('./commands');
const { ENGINE_INFO, MAX_INPUT_BYTES, runEngine } = require('./engine-runner');

const PORT = Number.parseInt(process.env.PORT || '10000', 10);
const DISCORD_TOKEN = process.env.DISCORD_TOKEN;
const MAX_CONCURRENT_JOBS = 2;
const USER_COOLDOWN_MS = 15_000;
const activeUsers = new Map();
let activeJobs = 0;
let botState = DISCORD_TOKEN ? 'connecting' : 'waiting_for_token';

const healthServer = http.createServer((request, response) => {
  const pathname = new URL(request.url || '/', 'http://localhost').pathname;
  if (request.method === 'GET' && pathname === '/health') {
    response.writeHead(200, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    });
    response.end(JSON.stringify({
      status: 'ok', bot: botState, activeJobs,
      uptimeSeconds: Math.floor(process.uptime()),
    }));
    return;
  }
  if (request.method === 'GET' && pathname === '/') {
    response.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
    response.end('Arena Deobfuscator Bot is running.');
    return;
  }
  response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
  response.end('Not found');
});

healthServer.listen(PORT, '0.0.0.0', () => {
  process.stdout.write(`Health endpoint listening on port ${PORT}.\n`);
});

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

function isAllowedAttachment(attachment) {
  return Boolean(attachment?.name && ['lua', 'luau', 'txt'].includes(
    attachment.name.split('.').pop()?.toLowerCase(),
  ));
}

async function readBoundedBody(response, maxBytes) {
  if (!response.body) throw new Error('empty-download');
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error('download-too-large');
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total);
}

function canStartJob(userId) {
  const now = Date.now();
  const previous = activeUsers.get(userId) || 0;
  if (now - previous < USER_COOLDOWN_MS || activeJobs >= MAX_CONCURRENT_JOBS) return false;
  activeUsers.set(userId, now);
  return true;
}

async function handleEngines(interaction) {
  const lines = Object.entries(ENGINE_INFO).map(([key, value]) =>
    `**${value.label}** (${key}) — ${value.type}. ${value.caveat}`,
  );
  await interaction.reply({
    content: `${lines.join('\n\n')}\n\nUploaded Lua/Luau is analyzed as data; it is not executed.`,
    ephemeral: true,
  });
}

async function handleDeobfuscate(interaction) {
  const engine = interaction.options.getString('engine', true);
  const attachment = interaction.options.getAttachment('file', true);

  if (!isAllowedAttachment(attachment)) {
    await interaction.reply({ content: 'Upload a .lua, .luau, or .txt file.', ephemeral: true });
    return;
  }
  if (Number(attachment.size) <= 0 || Number(attachment.size) > MAX_INPUT_BYTES) {
    await interaction.reply({ content: 'The file must be between 1 byte and 2 MB.', ephemeral: true });
    return;
  }
  if (!canStartJob(interaction.user.id)) {
    await interaction.reply({
      content: activeJobs >= MAX_CONCURRENT_JOBS
        ? 'The bot is busy. Try again shortly.'
        : 'Please wait 15 seconds before submitting another file.',
      ephemeral: true,
    });
    return;
  }

  activeJobs += 1;
  try {
    await interaction.deferReply({ ephemeral: true });
    const fileUrl = new URL(attachment.url);
    if (fileUrl.protocol !== 'https:' ||
        !['cdn.discordapp.com', 'media.discordapp.net'].includes(fileUrl.hostname)) {
      throw new Error('invalid-attachment-host');
    }
    const download = await fetch(fileUrl, { signal: AbortSignal.timeout(15_000) });
    if (!download.ok) throw new Error('attachment-download-failed');
    const declaredLength = Number(download.headers.get('content-length') || 0);
    if (declaredLength > MAX_INPUT_BYTES) throw new Error('download-too-large');
    const source = await readBoundedBody(download, MAX_INPUT_BYTES);
    if (source.length === 0 || source.length > MAX_INPUT_BYTES) throw new Error('invalid-input-size');

    const result = await runEngine({ engine, source, filename: attachment.name });
    const files = [new AttachmentBuilder(result.output, { name: result.outputName })];
    if (result.diagnostics) files.push(new AttachmentBuilder(result.diagnostics, { name: 'diagnostics.json' }));
    await interaction.editReply({
      content: `**Engine:** ${result.engine}\n${result.caveat}\n\nRecovery output may be incomplete. Only analyze code you own or are authorized to inspect.`,
      files,
    });
  } catch {
    await interaction.editReply({
      content: 'This engine could not process the file. It may be an unsupported format or a parsing failure.',
    }).catch(() => {});
  } finally {
    activeJobs = Math.max(0, activeJobs - 1);
    const cutoff = Date.now() - USER_COOLDOWN_MS * 4;
    for (const [id, timestamp] of activeUsers) {
      if (timestamp < cutoff) activeUsers.delete(id);
    }
  }
}

client.on('interactionCreate', async (interaction) => {
  if (!interaction.isChatInputCommand()) return;
  try {
    if (interaction.commandName === 'engines') await handleEngines(interaction);
    else if (interaction.commandName === 'deobfuscate') await handleDeobfuscate(interaction);
  } catch {
    if (interaction.deferred || interaction.replied) {
      await interaction.editReply({ content: 'The command failed. Please try again.' }).catch(() => {});
    } else {
      await interaction.reply({ content: 'The command failed. Please try again.', ephemeral: true }).catch(() => {});
    }
  }
});

client.once('ready', async () => {
  botState = 'online';
  try {
    await client.application.commands.set(commands);
    process.stdout.write('Slash commands registered.\n');
  } catch {
    process.stderr.write('Slash command registration failed. Check application permissions.\n');
  }
  process.stdout.write('Discord bot is online.\n');
});

if (DISCORD_TOKEN) {
  client.login(DISCORD_TOKEN).catch(() => {
    botState = 'login_failed';
    process.stderr.write('Discord login failed. Check DISCORD_TOKEN in Render environment.\n');
  });
} else {
  process.stderr.write('DISCORD_TOKEN is not set; HTTP health endpoint is active but bot is offline.\n');
}

async function shutdown() {
  botState = 'shutting_down';
  client.destroy();
  healthServer.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5_000).unref();
}
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
