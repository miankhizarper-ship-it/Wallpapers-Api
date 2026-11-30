<?php
/**
 * Minimal PHP relay for the wallpaper API (shared hosting friendly).
 *
 *   0) Upload this file, e.g. to https://example.com/relay/fetch.php
 *   1) (Recommended) set a secret:
 *        putenv('WALLPAPERS_RELAY_TOKEN=your-long-random-string');
 *        // or define('WALLPAPERS_RELAY_TOKEN', 'your-long-random-string');
 *   2) In wrangler.jsonc:
 *        "UPSTREAM_FETCH_PROXY": "https://example.com/relay/fetch.php?url={url}"
 *        // with a token:
 *        "UPSTREAM_FETCH_PROXY": "https://example.com/relay/fetch.php?url={url}&token=your-long-random-string"
 *
 * Test:
 *   curl -s -o /dev/null -w '%{http_code}\n' \
 *     'https://example.com/relay/fetch.php?url=https%3A%2F%2F4kwallpapers.com%2Fanime%2F'
 *
 * Only the wallpaper host is fetched - this is not an open proxy.
 */

declare(strict_types=1);

const ALLOWED_HOSTS = ['4kwallpapers.com', 'www.4kwallpapers.com'];

header('X-Content-Type-Options: nosniff');

function fail(int $status, string $message): void
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode(['error' => $message], JSON_UNESCAPED_SLASHES);
    exit;
}

$expectedToken = getenv('WALLPAPERS_RELAY_TOKEN') ?: (defined('WALLPAPERS_RELAY_TOKEN') ? WALLPAPERS_RELAY_TOKEN : '');
$givenToken = $_GET['token'] ?? ($_SERVER['HTTP_X_RELAY_TOKEN'] ?? '');

if ($expectedToken !== '' && !hash_equals($expectedToken, (string) $givenToken)) {
    fail(401, 'Unauthorized');
}

$raw = $_GET['url'] ?? '';
if (!is_string($raw) || $raw === '') {
    fail(400, 'Missing ?url=');
}

$target = filter_var($raw, FILTER_VALIDATE_URL);
if ($target === false) {
    fail(400, 'Invalid ?url=');
}

$parts = parse_url($target);
if (($parts['scheme'] ?? '') !== 'https') {
    fail(400, 'Only https URLs are allowed');
}
if (!in_array(strtolower($parts['host'] ?? ''), ALLOWED_HOSTS, true)) {
    fail(403, 'Host not allowed: ' . ($parts['host'] ?? ''));
}

$ch = curl_init($target);
curl_setopt_array($ch, [
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_FOLLOWLOCATION => true,
    CURLOPT_MAXREDIRS => 3,
    CURLOPT_CONNECTTIMEOUT => 8,
    CURLOPT_TIMEOUT => 15,
    CURLOPT_ENCODING => '',
    CURLOPT_USERAGENT => 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    CURLOPT_HTTPHEADER => [
        'Accept: text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language: en-US,en;q=0.9',
        'Referer: https://' . ($parts['host'] ?? '') . '/',
    ],
]);

$body = curl_exec($ch);
$status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
$contentType = (string) (curl_getinfo($ch, CURLINFO_CONTENT_TYPE) ?: 'text/html; charset=utf-8');
$error = curl_error($ch);
curl_close($ch);

if ($body === false) {
    fail(502, 'Relay fetch failed: ' . $error);
}

http_response_code($status > 0 ? $status : 502);
header('Content-Type: ' . $contentType);
header('X-Relay-Status: ' . $status);
// Successful pages are worth caching; blocks are not.
header('Cache-Control: ' . ($status === 200 ? 'public, max-age=120, s-maxage=300' : 'no-store'));
echo $body;
