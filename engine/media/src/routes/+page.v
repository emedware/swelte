// Library dogfood route for `/`: exercises SSR-safe media descriptors
// exactly like a consumer would. Never published (not in `files`).
module media_dogfood

@[get]
pub fn probe() string {
	return 'media dogfood'
}
