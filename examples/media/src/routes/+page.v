// Standalone media recorder route handler. The recorder itself is purely
// local (browser capture/playback); this probe only proves SSR-safe routing.
module media_page

@[get]
pub fn probe() string {
	return 'media recorder'
}
