'use strict';

async function main() {
  const [action, target, ...extra] = process.argv.slice(2);
  const writes = ['ask', 'reply'].includes(action);
  if ((!writes && !['peers', 'inbox'].includes(action)) || writes !== Boolean(target) || extra.length) {
    throw Error('Usage: step-questions.js peers | inbox | ask SESSION_ID | reply QUESTION_ID');
  }
  const {OPEN_DEV_FLOW_PEER_URL: url, OPEN_DEV_FLOW_PEER_CREDENTIAL: credential} = process.env;
  if (!/^http:\/\/(?:127\.0\.0\.1|\[::1\]):[0-9]+\/api\/step-questions$/.test(url) || !credential) {
    throw Error('The local step inbox is unavailable in this session.');
  }

  const body = {action, target};
  if (writes) {
    let input = '';
    process.stdin.setEncoding('utf8');
    for await (const chunk of process.stdin) {
      input += chunk;
      if (Buffer.byteLength(input) > 64 * 1024) throw Error('Input exceeds 64 KiB');
    }
    let payload;
    try {
      payload = JSON.parse(input);
    } catch {
      throw Error('Provide a JSON object with a text field on stdin.');
    }
    if (typeof payload?.text !== 'string') throw Error('Provide a text field on stdin.');
    body.text = payload.text;
  }

  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {'Content-Type': 'application/json', 'X-Step-Inbox-Credential': credential},
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    throw Error('The local step inbox is offline or unreachable.');
  }
  // Keep terminal controls and multiline content escaped as JSON data.
  const output = JSON.stringify(await response.json()).replace(/[\u007f-\u009f\u2028-\u202e\u2066-\u2069]/g,
    char => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'));
  console.log(output);
  if (!response.ok) process.exitCode = 1;
}

main().catch(error => {
  console.error(JSON.stringify({error: error.message}));
  process.exitCode = 1;
});
