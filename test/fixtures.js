/**
 * HTML fixtures.
 *
 * These mirror the markup the two source sites serve (verified against the live
 * pages), so the tests exercise the same selectors the scrapers use.
 */

export const fourKListing = `<!DOCTYPE html>
<html>
	<head><title>4K Anime Wallpapers</title></head>
	<body>
		<div id="categories-menu">
			<a href="/abstract/">Abstract</a>
			<a href="/anime/">Anime 1234</a>
			<a href="/black-dark/">Black</a>
			<a href="/anime/">Anime</a>
		</div>

		<div class="wallpapers__list">
			<div class="wallpapers__item">
				<a href="/anime/dandadan-season-3-27978.html" title="Dandadan Wallpaper">
					<img src="/images/walls/thumbs/27978.jpg" alt="Dandadan, Season 3, Okarun">
				</a>
				<div class="wallpapers__item__info">
					<a href="/dandadan" title="Dandadan Wallpapers">Dandadan</a>
					<a href="/season-3" title="Season 3 Wallpapers">Season 3</a>
				</div>
			</div>

			<div class="wallpapers__item">
				<a href="/5k-wallpapers/" title="5K Wallpapers Collection">
					<img src="/images/walls/thumbs/collection.jpg" alt="5K collection">
				</a>
			</div>

			<div class="wallpapers__item">
				<a href="https://4kwallpapers.com/anime/asta-red-aesthetic-28014.html" title="Asta Wallpaper">
					<img data-src="/images/walls/thumbs/28014.jpg" alt="Asta">
				</a>
			</div>

			<div class="wallpapers__item">
				<a href="/anime/dandadan-season-3-27978.html" title="Duplicate">
					<img src="/images/walls/thumbs/27978.jpg">
				</a>
			</div>
		</div>

		<p class="pages">
			<a href="/anime/">1</a>
			<a href="/anime/?page=2">2</a>
			<a href="/anime/?page=3">3</a>
			…
			<a href="/anime/?page=78">78</a>
			<a href="/anime/?page=2">Next ›</a>
		</p>
	</body>
</html>`;

export const fourKDetails = `<!DOCTYPE html>
<html>
	<head>
		<meta property="og:title" content="Dandadan Wallpaper 4K, Season 3">
	</head>
	<body>
		<h1>Dandadan Season 3 Wallpaper</h1>
		<p class="wall-intro">
			Get this Cool Dandadan background in 7680x4320 8K resolution from Anime category.
		</p>

		<div class="wallpaper-resolutions">
			<a href="/images/wallpapers/dandadan-season-3-1920x1080-27978.jpg">1920x1080 (Full HD 1080p) | Compatible Resolutions</a>
			<a href="/images/wallpapers/dandadan-season-3-3840x2160-27978.jpg">
				3840x2160 (4K UHD)
			</a>
			<a href="/download/other-thing">Not an image link</a>
		</div>

		<div class="pic-right">
			<div class="tags">
				<a href="/anime">Anime</a>
				<a href="/dandadan">Dandadan</a>
				<a href="/anime">Anime</a>
			</div>
		</div>
	</body>
</html>`;

/** A category page served for a wallpaper URL without the `.html` suffix. */
export const fourKCategoryPage = `<!DOCTYPE html>
<html>
	<body>
		<h1>Anime Wallpapers</h1>
		<p>Explore recently added wallpapers from Anime category.</p>
		<div class="wallpapers__list">
			<div class="wallpapers__item">
				<a href="/anime/dandadan-season-3-27978.html" title="Dandadan Wallpaper">
					<img src="/images/walls/thumbs/27978.jpg">
				</a>
			</div>
		</div>
	</body>
</html>`;

/** Search page that renders no results grid at all. */
export const fourKNoResults = `<!DOCTYPE html>
<html>
	<body>
		<h1>Search</h1>
		<p>No wallpapers found for your query.</p>
	</body>
</html>`;

/** What the upstream returns for a wallpaper that does not exist. */
export const notFoundPage = `<!DOCTYPE html><html><body><h1>404 Not Found</h1></body></html>`;
