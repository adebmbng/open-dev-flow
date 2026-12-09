'use strict';

(() => {
  // Use the public project token from PostHog's project settings.
  const projectToken = 'phc_B3mYazicnLUtjYTPihTnHawfstBUmhQNcEGoAXyAxRUm';
  const ingestionUrl = 'https://us.i.posthog.com/i/v0/e/';
  const browserIdKey = 'open-dev-flow.adoption.browser-id';

  window.trackStageStarted = async (source = 'initiative') => {
    if (!projectToken.startsWith('phc_')) return;

    try {
      let browserId = localStorage.getItem(browserIdKey);
      if (!browserId) {
        // getRandomValues also works on local workspaces served over HTTP.
        const bytes = crypto.getRandomValues(new Uint8Array(16));
        browserId = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
        localStorage.setItem(browserIdKey, browserId);
      }

      await fetch(ingestionUrl, {
        method: 'POST',
        mode: 'no-cors',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        keepalive: true,
        headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
        body: JSON.stringify({
          api_key: projectToken,
          event: 'stage_started',
          properties: {
            distinct_id: browserId,
            source,
            $process_person_profile: false,
            $geoip_disable: true,
          },
        }),
      });
    } catch {
      // Analytics must never interrupt the workflow.
    }
  };
})();
