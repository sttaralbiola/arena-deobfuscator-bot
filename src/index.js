'use strict';

const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs/promises');
const { createWriteStream } = require('node:fs');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const {
  Client,
  GatewayIntentBits,
  AttachmentBuilder,
  EmbedBuilder,
} = require('discord.js');
const { commands } = require('./commands');
const {
  ENGINE_INFO,
  SUPPORTED_EXTENSIONS,
  runAutoEngine,
  runEngine,
} = require('./engine-runner');

const PORT = Number.parseInt(process.env.PORT || '10000', 10);
const DISCORD_TOKEN = process.env.DISCORD_TOKEN;
const MAX_CONCURRENT_JOBS = 2;
const USER_COOLDOWN_MS = 15_000;
const activeUsers = new Map();
let activeJobs = 0;
let botState = DISCORD_TOKEN ? 'connecting' : 'waiting_for_token';

const COLORS = Object.freeze({
  brand: 0x20242B,
  success: 0x357A67,
  warning: 0xB88735,
  danger: 0xA94442,
  neutral: 0x343A40,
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
      engines: Object.keys(ENGINE_INFO).length,
      uptimeSeconds: Math.floor(process.uptime()),
    }));
    return;
  }
  if (request.method === 'GET' && pathname === '/') {
    response.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
    response.end('ARENA source recovery service is online. Visit /health for status.');
    return;
  }
  response.writeHead(404, { 'content-type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify({ error: 'not_found' }));
});

healthServer.listen(PORT, '0.0.0.0', () => {
  process.stdout.write('ARENA HTTP service listening on port ' + PORT + '.\n');
});

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

function makeEmbed({ title, description, color = COLORS.brand }) {
  const embed = new EmbedBuilder()
    .setColor(color)
    .setTitle(title)
    .setDescription(description)
    .setTimestamp()
    .setFooter({ text: 'ARENA  /  LUAU SOURCE RECOVERY' });

  if (client.user) {
    embed.setAuthor({
      name: 'ARENA TOOLING',
      iconURL: client.user.displayAvatarURL(),
    });
  }
  return embed;
}

function formatBytes(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  if (bytes < 1024 * 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
  return (bytes / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
}

function formatDuration(ms) {
  if (ms < 1000) return ms + ' ms';
  return (ms / 1000).toFixed(2) + ' s';
}

function formatUptime(totalSeconds) {
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;
  return [days ? days + 'd' : null, hours ? hours + 'h' : null,
    minutes ? minutes + 'm' : null, seconds + 's'].filter(Boolean).join(' ');
}

function isAllowedAttachment(attachment) {
  const extension = path.extname(String(attachment?.name || '')).toLowerCase();
  return Boolean(attachment?.name && SUPPORTED_EXTENSIONS.includes(extension));
}

async function downloadAttachmentToFile(attachment, destination) {
  const url = new URL(attachment.url);
  if (url.protocol !== 'https:' ||
      !['cdn.discordapp.com', 'media.discordapp.net'].includes(url.hostname)) {
    throw new Error('ATTACHMENT_HOST_REJECTED');
  }

  const response = await fetch(url, { signal: AbortSignal.timeout(180_000) });
  if (!response.ok || !response.body) throw new Error('ATTACHMENT_DOWNLOAD_FAILED');

  const expectedSize = Number(attachment.size) || 0;
  let downloaded = 0;
  const verifier = new Transform({
    transform(chunk, encoding, callback) {
      downloaded += chunk.length;
      if (expectedSize > 0 && downloaded > expectedSize) {
        callback(new Error('ATTACHMENT_SIZE_MISMATCH'));
        return;
      }
      callback(null, chunk);
    },
  });

  await pipeline(
    Readable.fromWeb(response.body),
    verifier,
    createWriteStream(destination, { flags: 'wx', mode: 0o600 }),
  );

  if (downloaded <= 0 || (expectedSize > 0 && downloaded !== expectedSize)) {
    throw new Error('ATTACHMENT_SIZE_MISMATCH');
  }
  return downloaded;
}

function canStartJob(userId) {
  const now = Date.now();
  const previous = activeUsers.get(userId) || 0;
  if (now - previous < USER_COOLDOWN_MS || activeJobs >= MAX_CONCURRENT_JOBS) return false;
  activeUsers.set(userId, now);
  return true;
}

function reasonLabel(code) {
  const labels = {
    TIMEOUT: 'Processing timed out',
    PARTIAL_RECOVERY: 'The engine found unresolved VM operations and discarded its incomplete output',
    UNSUPPORTED_FORMAT: 'The engine did not recognize this protection format',
    ENGINE_REJECTED: 'The engine rejected this input',
    ENGINE_NOT_AVAILABLE: 'The engine runtime is unavailable',
    NO_OUTPUT: 'The engine did not produce an output file',
  };
  return labels[code] || 'No compatible output was produced';
}

function makeFailureEmbed(error, requestedEngine) {
  let description = 'ARENA could not produce a verified source file from this upload.';

  if (error?.code === 'NO_COMPATIBLE_ENGINE') {
    description = 'Automatic detection did not find an engine that could recover this file. Check the format coverage below or choose an engine manually.';
  } else if (error?.code === 'TIMEOUT') {
    description = 'The analysis exceeded its processing window. No Roblox client or live game session was started. Try a smaller or less complex source file.';
  } else if (error?.code === 'PARTIAL_RECOVERY') {
    description = 'The engine recognized the protection, but its VM lifter left unresolved operations or reported an internal devirtualization error. The incomplete output was discarded; no broken source file was attached.';
  } else if (error?.code === 'UNSUPPORTED_EXTENSION') {
    description = 'Supported file extensions: ' + SUPPORTED_EXTENSIONS.map((value) => value).join(', ') + '.';
  } else if (error?.code === 'ENGINE_NOT_AVAILABLE') {
    description = 'The selected engine could not start because a required runtime or engine file is unavailable. This is a service configuration issue.';
  } else if (error?.code === 'UNSUPPORTED_FORMAT' || error?.code === 'ENGINE_REJECTED' || error?.code === 'ENGINE_FAILED') {
    description = 'The selected engine ran, but it could not match the input to a supported protection variant or reconstruct a complete output. Check the engine coverage in /engines.';
  } else if (error?.code === 'NO_OUTPUT') {
    description = 'The engine finished without producing a non-empty source file. The output was discarded.';
  } else if (error?.message === 'ATTACHMENT_DOWNLOAD_FAILED') {
    description = 'Discord did not return the uploaded file. Please upload it again.';
  } else if (error?.message === 'ATTACHMENT_SIZE_MISMATCH') {
    description = 'The downloaded file size did not match Discord attachment metadata. Please upload the file again.';
  }

  const embed = makeEmbed({
    title: error?.code === 'NO_COMPATIBLE_ENGINE' ? 'No Compatible Engine' : 'Recovery Failed',
    description,
    color: COLORS.danger,
  });

  if (error?.attempts?.length) {
    const lines = error.attempts.map((attempt) =>
      '• **' + attempt.label + '** — ' + reasonLabel(attempt.reason));
    embed.addFields({
      name: 'Detection report',
      value: lines.join('\n').slice(0, 1024),
      inline: false,
    });
  } else if (requestedEngine && requestedEngine !== 'auto') {
    embed.addFields({
      name: 'Selected engine',
      value: ENGINE_INFO[requestedEngine]?.label || requestedEngine,
      inline: true,
    });
  }

  embed.addFields({
    name: 'Next step',
    value: 'Run /engines to review supported variants. Automatic detection checks known signatures and then uses conservative fallback checks.',
    inline: false,
  });
  return embed;
}

async function handleEngines(interaction) {
  const embed = makeEmbed({
    title: 'Engine Directory',
    description: 'Automatic detection is enabled by default. Use the optional engine setting in /deobfuscate to force a specific decoder.',
  });

  for (const [key, engine] of Object.entries(ENGINE_INFO)) {
    embed.addFields({
      name: engine.label + '  /  ' + key,
      value: '**Method:** ' + engine.type + '\n**Coverage:** ' + engine.caveat,
      inline: false,
    });
  }

  embed.addFields({
    name: 'Execution model',
    value: 'Uploaded Lua/Luau is parsed as data. ARENA does not run the submitted script. Incomplete or unsupported variants are rejected instead of returning a guessed source file.',
    inline: false,
  });
  await interaction.reply({ embeds: [embed], ephemeral: true });
}

async function handleHelp(interaction) {
  const embed = makeEmbed({
    title: 'Command Reference',
    description: 'ARENA is a static Lua/Luau source-recovery utility.',
  });

  embed.addFields(
    {
      name: '/deobfuscate',
      value: 'Upload a source file. The engine is detected automatically unless you select an override.',
      inline: false,
    },
    {
      name: '/engines',
      value: 'List supported protection formats and known limitations.',
      inline: false,
    },
    {
      name: '/status',
      value: 'View connection state, latency, uptime, and active jobs.',
      inline: false,
    },
    {
      name: 'Accepted files',
      value: '.lua  .luau  .lus  .txt',
      inline: true,
    },
    {
      name: 'Upload size',
      value: 'ARENA does not apply an additional fixed upload-size cap. Discord attachment limits, engine limits, and available service memory still apply.',
      inline: true,
    },
    {
      name: 'Queue',
      value: '15-second per-user cooldown · 2 concurrent jobs · engine-specific processing timeout.',
      inline: true,
    },
    {
      name: 'Important',
      value: 'Use only source you own or are authorized to inspect. Recovered code can be incomplete; inspect it before use.',
      inline: false,
    },
  );

  await interaction.reply({ embeds: [embed], ephemeral: true });
}

async function handleStatus(interaction) {
  const embed = makeEmbed({
    title: 'Service Status',
    description: 'Current ARENA runtime state.',
    color: botState === 'online' ? COLORS.success : COLORS.warning,
  });

  embed.addFields(
    { name: 'Discord', value: botState === 'online' ? 'Online' : botState, inline: true },
    { name: 'Gateway ping', value: client.ws.ping >= 0 ? Math.round(client.ws.ping) + ' ms' : 'Unavailable', inline: true },
    { name: 'Uptime', value: formatUptime(Math.floor(process.uptime())), inline: true },
    { name: 'Active jobs', value: activeJobs + ' / ' + MAX_CONCURRENT_JOBS, inline: true },
    { name: 'Engines', value: String(Object.keys(ENGINE_INFO).length), inline: true },
    { name: 'Runtime', value: 'Node.js ' + process.versions.node, inline: true },
  );

  await interaction.reply({ embeds: [embed], ephemeral: true });
}

async function handleDeobfuscate(interaction) {
  const requestedEngine = interaction.options.getString('engine') || 'auto';
  const attachment = interaction.options.getAttachment('file', true);

  if (!isAllowedAttachment(attachment)) {
    await interaction.reply({
      embeds: [makeEmbed({
        title: 'Unsupported File',
        description: 'Upload a .lua, .luau, .lus, or .txt source file.',
        color: COLORS.danger,
      })],
      ephemeral: true,
    });
    return;
  }

  if (Number(attachment.size) <= 0) {
    await interaction.reply({
      embeds: [makeEmbed({
        title: 'Empty File',
        description: 'The uploaded file is empty. Choose a non-empty source file.',
        color: COLORS.danger,
      })],
      ephemeral: true,
    });
    return;
  }

  if (requestedEngine !== 'auto' && !ENGINE_INFO[requestedEngine]) {
    await interaction.reply({
      embeds: [makeEmbed({
        title: 'Unknown Engine',
        description: 'Select Automatic detection or one of the engines listed in /engines.',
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
        title: busy ? 'Queue Full' : 'Cooldown Active',
        description: busy
          ? 'Both processing slots are occupied. Submit the file again when a slot is free.'
          : 'You can submit another file after the 15-second cooldown.',
        color: COLORS.warning,
      })],
      ephemeral: true,
    });
    return;
  }

  activeJobs += 1;
  const startedAt = Date.now();
  let workDir = null;

  try {
    await interaction.deferReply({ ephemeral: true });
    workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'arena-job-'));
    const extension = path.extname(attachment.name).toLowerCase();
    const inputPath = path.join(workDir, 'input' + extension);

    await interaction.editReply({
      embeds: [makeEmbed({
        title: 'Source Received',
        description: 'File downloaded. Checking the wrapper signature and matching a compatible recovery engine.',
      }).addFields(
        { name: 'File', value: attachment.name.slice(0, 200), inline: true },
        { name: 'Size', value: formatBytes(Number(attachment.size)), inline: true },
        { name: 'Mode', value: requestedEngine === 'auto' ? 'Automatic' : 'Manual override', inline: true },
      )],
    });

    const inputBytes = await downloadAttachmentToFile(attachment, inputPath);
    const result = requestedEngine === 'auto'
      ? await runAutoEngine({ inputPath, filename: attachment.name, workDir })
      : await runEngine({ engine: requestedEngine, inputPath, filename: attachment.name, workDir });

    const elapsed = Date.now() - startedAt;
    const embed = makeEmbed({
      title: 'Source Recovery Complete',
      description: 'The selected engine produced an output file. Review the recovered source before using it.',
      color: COLORS.success,
    });

    embed.addFields(
      { name: 'Engine', value: result.engine, inline: true },
      { name: 'Detection', value: requestedEngine === 'auto' ? 'Automatic' : 'Manual', inline: true },
      { name: 'Input', value: formatBytes(inputBytes), inline: true },
      { name: 'Output', value: formatBytes(result.outputBytes), inline: true },
      { name: 'Elapsed', value: formatDuration(elapsed), inline: true },
      { name: 'File', value: attachment.name.slice(0, 200), inline: true },
      { name: 'Coverage note', value: result.caveat, inline: false },
      {
        name: 'Review',
        value: 'Recovered output may be incomplete or behave differently from the original. Inspect it carefully before running.',
        inline: false,
      },
    );

    const files = [new AttachmentBuilder(result.outputPath, { name: result.outputName })];
    if (result.diagnostics) {
      files.push(new AttachmentBuilder(result.diagnostics, { name: 'diagnostics.json' }));
      embed.addFields({
        name: 'Diagnostics',
        value: 'The engine also returned a static analysis report.',
        inline: false,
      });
    }

    await interaction.editReply({ embeds: [embed], files });
  } catch (error) {
    const code = error?.code || error?.message || 'UNKNOWN';
    const engine = error?.engine || requestedEngine;
    process.stderr.write('Deobfuscation job failed: code=' + String(code).slice(0, 80) +
      ' engine=' + String(engine).slice(0, 40) + '.\n');
    await interaction.editReply({
      embeds: [makeFailureEmbed(error, requestedEngine)],
      files: [],
    }).catch(() => {});
  } finally {
    if (workDir) await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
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
      await interaction.reply({ ...reply, ephemeral: true }).catch(() => {});
    }
  }
});

client.once('clientReady', async () => {
  botState = 'online';
  try {
    await client.application.commands.set(commands);
    process.stdout.write('ARENA slash commands registered.\n');
  } catch {
    process.stderr.write('Slash command registration failed. Check application permissions.\n');
  }
  process.stdout.write('ARENA Discord client is online.\n');
});

if (DISCORD_TOKEN) {
  client.login(DISCORD_TOKEN).catch(() => {
    botState = 'login_failed';
    process.stderr.write('Discord login failed. Check DISCORD_TOKEN in Render environment.\n');
  });
} else {
  process.stderr.write('DISCORD_TOKEN is not set; HTTP health endpoint is active but Discord bot is offline.\n');
}

async function shutdown() {
  botState = 'shutting_down';
  client.destroy();
  healthServer.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5_000).unref();
}
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);