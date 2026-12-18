// Raw Pages checkout is production only. Local demos and bundles supply their own module.
if (typeof location !== 'undefined' &&
    !location.href.startsWith('https://itriedathing.github.io/beyas-big-day/')) {
  throw new Error('Wrong planner origin. Use the development server or a packaged site.');
}
// Public configuration only. Never put a secret or service-role key here.
export const config = {
  invitationEmail: true,
  supabaseUrl: 'https://nennjenlgfkblsmpkzfr.supabase.co',
  publishableKey: 'sb_publishable_NRlv2JvA8nf5Tnm2xNwaYg_CBy2GQPS',
};
