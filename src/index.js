'use strict';

const http = require('node:http');
const {
  Client,
  GatewayIntentBits,
  AttachmentBuilder,
  EmbedBuilder,
} = require('discord.js');
const { commands } = require('./commands');
const { ENGINE_INFO, MAX_INPUT_BYTES, runEngine } = require('./engine-runner');

const PORT = Number.parseInt(process.env.PORT || '10000', 10);
const DISCORD_TOKEN = process.env.DISCORD_TOKEN;
const MAX_CONCURRENT_JOBS = 2;
const USER_COOLDOWN_MS = 15_000;
const activeUsers = new Map();
let activeJobs = 0;
let botState = DISCORD_TOKEN ? 'connecting' : 'waiting_for_token';

const COLORS = Object.freeze({
  brand: 0x5865F2,
  success: 0x2ECC71,
  warning: 0xF1C40F,
  danger: 0xED4245,
  neutral: 0x2B2D31,
});

const healthServer = http.createServer((request, response) => {
  const pathname = new URL(request.url || '/', 'http://localhost').pathname;
  if (request.method === 'GET' && pathname === '/health') {
    response.writeHead(200, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    });
    response.end(JSON.stringify({
      status: 'ok',
      bot: botState,
      activeJobs,
      maxConcurrentJobs: MAX_CONCURRENT_JOBS,
      uptimeSeconds: Math.floor(process.uptime()),
    }));
    return;
  }
  if (request.method === 'GET' && pathname === '/') {
    response.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
    response.end('ARENA Deobfuscator is online. Visit /health for service status.');
    return;
  }
  response.writeHead(404, { 'content-type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify({ error: 'not_found' }));
});

healthServer.listen(PORT, '0.0.0.0', () => {
  process.stdout.write(`HTTP health service listening on port ${PORT}.\n`);
});

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

function makeEmbed({ title, description, color = COLORS.brand }) {
  const embed = new EmbedBuilder()
    .setColor(color)
    .setTitle(title)
    .setDescription(description)
    .setTimestamp()
    .setFooter({ text: 'ARENA • Static Lua / Luau Analysis' });

  if (client.user) {
    embed.setAuthor({
      name: 'ARENA DEOBFUSCATOR',
      iconURL: client.user.displayAvatarURL(),
    });
  }
  return embed;
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDuration(ms) {
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(2)} seconds`;
}

function formatUptime(totalSeconds) {
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;
  return [days ? `${days}d` : null, hours ? `${hours}h` : null,
    minutes ? `${minutes}m` : null, `${seconds}s`].filter(Boolean).join(' ');
}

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
  const embed = makeEmbed({
    title: 'Supported Engines',
    description: 'Choose the engine that matches the protection family of your source file. Detection is not guaranteed; each engine only supports specific formats.',
  });

  for (const [key, engine] of Object.entries(ENGINE_INFO)) {
    embed.addFields({
      name: `${engine.label}  •  ${key}`,
      value: `**Method:** ${engine.type}\n**Compatibility:** ${engine.caveat}`,
      inline: false,
    });
  }

  embed.addFields({
    name: 'Processing policy',
    value: 'Source files are treated as data and are not executed by the bot. Results can be incomplete and are not guaranteed to be equivalent to the original program.',
    inline: false,
  });

  await interaction.reply({ embeds: [embed], ephemeral: true });
}

async function handleHelp(interaction) {
  const embed = makeEmbed({
    title: 'Command Guide',
    description: 'ARENA provides static Lua/Luau source analysis through a small set of dedicated engines.',
  });

  embed.addFields(
    {
      name: '/deobfuscate',
      value: 'Submit a source file and select its matching engine. The recovered output is returned as a downloadable attachment.',
      inline: false,
    },
    {
      name: '/engines',
      value: 'View supported protection families, engine methods, and compatibility notes.',
      inline: false,
    },
    {
      name: '/status',
      value: 'View the current bot connection, uptime, and job queue usage.',
      inline: false,
    },
    {
      name: 'Accepted files',
      value: '`.lua`, `.luau`, and `.txt` • Maximum input size: **2 MB**.',
      inline: true,
    },
    {
      name: 'Usage limits',
      value: '15-second per-user cooldown • 2 concurrent jobs • 30-second engine timeout.',
      inline: true,
    },
    {
      name: 'Important',
      value: 'Only submit code you own or are authorized to inspect. Static recovery may be partial. Never assume generated output is safe to run.',
      inline: false,
    },
  );

  await interaction.reply({ embeds: [embed], ephemeral: true });
}

async function handleStatus(interaction) {
  const embed = makeEmbed({
    title: 'Service Status',
    description: 'Live runtime information for the ARENA Discord bot.',
    color: botState === 'online' ? COLORS.success : COLORS.warning,
  });

  embed.addFields(
    { name: 'Discord connection', value: botState === 'online' ? '🟢 Online' : `🟡 ${botState}`, inline: true },
    { name: 'Gateway latency', value: client.ws.ping >= 0 ? `${Math.round(client.ws.ping)} ms` : 'Unavailable', inline: true },
    { name: 'Uptime', value: formatUptime(Math.floor(process.uptime())), inline: true },
    { name: 'Active jobs', value: `${activeJobs} / ${MAX_CONCURRENT_JOBS}`, inline: true },
    { name: 'Available engines', value: String(Object.keys(ENGINE_INFO).length), inline: true },
    { name: 'Runtime', value: `Node.js ${process.versions.node}`, inline: true },
  );

  await interaction.reply({ embeds: [embed], ephemeral: true });
}

async function handleDeobfuscate(interaction) {
  const engine = interaction.options.getString('engine', true);
  const attachment = interaction.options.getAttachment('file', true);

  if (!isAllowedAttachment(attachment)) {
    await interaction.reply({
      embeds: [makeEmbed({
        title: 'Unsupported File',
        description: 'Please upload a `.lua`, `.luau`, or `.txt` source file.',
        color: COLORS.danger,
      })],
      ephemeral: true,
    });
    return;
  }

  if (Number(attachment.size) <= 0 || Number(attachment.size) > MAX_INPUT_BYTES) {
    await interaction.reply({
      embeds: [makeEmbed({
        title: 'Invalid File Size',
        description: 'The uploaded file must be larger than 0 bytes and no bigger than **2 MB**.',
        color: COLORS.danger,
      })],
      ephemeral: true,
    });
    return;
  }

  if (!canStartJob(interaction.user.id)) {
    const busy = activeJobs >= MAX_CONCURRENT_JOBS;
    await interaction.reply({
      embeds: [makeEmbed({
        title: busy ? 'Service Busy' : 'Please Wait',
        description: busy
          ? 'All processing slots are currently occupied. Please try again shortly.'
          : 'You can submit another file after the **15-second cooldown**.',
        color: COLORS.warning,
      })],
      ephemeral: true,
    });
    return;
  }

  activeJobs += 1;
  const startedAt = Date.now();
  try {
    await interaction.deferReply({ ephemeral: true });
    await interaction.editReply({
      embeds: [makeEmbed({
        title: 'Analysis in Progress',
        description: 'Your file has been received. The selected static engine is processing it now.',
      }).addFields(
        { name: 'Selected engine', value: ENGINE_INFO[engine]?.label || engine, inline: true },
        { name: 'Input file', value: attachment.name.slice(0, 200), inline: true },
        { name: 'File size', value: formatBytes(Number(attachment.size)), inline: true },
      )],
    });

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
    const elapsed = Date.now() - startedAt;
    const embed = makeEmbed({
      title: 'Analysis Completed',
      description: 'The engine finished processing your file. The recovered source is attached below.',
      color: COLORS.success,
    });

    embed.addFields(
      { name: 'Engine', value: result.engine, inline: true },
      { name: 'Input file', value: attachment.name.slice(0, 200), inline: true },
      { name: 'Input size', value: formatBytes(source.length), inline: true },
      { name: 'Processing time', value: formatDuration(elapsed), inline: true },
      { name: 'Output', value: `\`${result.outputName}\`\ • Attached below`, inline: true },
      { name: 'Compatibility note', value: result.caveat, inline: false },
    );

    embed.addFields({
      name: 'Review before use',
      value: 'Recovery may be partial or inaccurate. Inspect the output carefully and only use code you trust.',
      inline: false,
    });

    const files = [new AttachmentBuilder(result.output, { name: result.outputName })];
    if (result.diagnostics) {
      files.push(new AttachmentBuilder(result.diagnostics, { name: 'diagnostics.json' }));
      embed.addFields({
        name: 'Diagnostics',
        value: 'A static analysis diagnostics report is also attached.',
        inline: false,
      });
    }

    await interaction.editReply({ embeds: [embed], files });
  } catch {
    await interaction.editReply({
      embeds: [makeEmbed({
        title: 'Analysis Failed',
        description: 'The selected engine could not process this file. The format may be unsupported, the input may be malformed, or the analysis may have exceeded its time limit. Try a compatible engine and review the supported formats with `/engines`.',
        color: COLORS.danger,
      })],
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
    else if (interaction.commandName === 'help') await handleHelp(interaction);
    else if (interaction.commandName === 'status') await handleStatus(interaction);
    else if (interaction.commandName === 'deobfuscate') await handleDeobfuscate(interaction);
  } catch {
    const reply = {
      embeds: [makeEmbed({
        title: 'Command Error',
        description: 'The command could not be completed. Please try again.',
        color: COLORS.danger,
      })],
      ephemeral: true,
    };
    if (interaction.deferred || interaction.replied) {
      await interaction.editReply(reply).catch(() => {});
    } else {
      await interaction.reply(reply).catch(() => {});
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
