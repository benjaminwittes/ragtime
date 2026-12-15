import { AppLink } from '@/components/AppLink'
import { DocsTrigger } from '@/docs/DocsTrigger'
import { AccessSettings } from '@/llm/AccessSettings'

/**
 * The site footer of Mary Ford and Samara's home-page mock-up (2026-12, staging):
 * About, Support and Contact on the band's deep teal, then the wordmark and
 * "a project of Lawfare".
 *
 * The base line also carries what left the site bar for the mock-up's nav: the
 * Docs overlay, the Explorer and AI access, beside the two legal pages the hub's
 * old footer held. They are the same components the bar used to mount, so their
 * sheets and shortcuts behave as they did.
 */
export function SiteFooter() {
  return (
    <footer className="rt-foot" style={{ viewTransitionName: 'hub-footer' }}>
      <div className="rt-foot-in">
        <div>
          <h4>About</h4>
          <p className="rt-foot-lead">RAGtime is a Lawfare Institute research surface.</p>
          <p>
            Free tier covers structured filtering and free keyword search; AI features
            require either your own provider API key or a paid prepaid balance billed by
            Lawfare.
          </p>
          <p>
            The corpora here are democracy-sensitive materials held in a queryable form;
            corpus loaders are reproducible and open-source.
          </p>
        </div>
        <div>
          <h4>Support</h4>
          <p>
            Lawfare is proud to provide all our content free of charge and without a
            subscription. You can support our work by donating at{' '}
            <a href="https://givebutter.com" target="_blank" rel="noopener noreferrer">
              givebutter.com
            </a>{' '}
            or becoming a monthly donor at{' '}
            <a href="https://lawfare.substack.com" target="_blank" rel="noopener noreferrer">
              lawfare.substack.com
            </a>{' '}
            or{' '}
            <a href="https://www.patreon.com/lawfare" target="_blank" rel="noopener noreferrer">
              www.patreon.com/lawfare
            </a>
            .
          </p>
        </div>
        <div>
          <h4>Contact</h4>
          <p>
            For data and other RAGtime inquiries, please contact{' '}
            <a href="mailto:ragtime@lawfaremedia.org">ragtime@lawfaremedia.org</a>.
          </p>
        </div>
      </div>
      <div className="rt-foot-base">
        <span className="rt-foot-wm">RAGtime</span>
        <span className="rt-foot-links">
          <DocsTrigger />
          <AppLink to="/explorer">Explorer</AppLink>
          <AccessSettings />
          <AppLink to="/privacy">Privacy Policy</AppLink>
          <AppLink to="/terms">Terms of Service</AppLink>
        </span>
        <span>
          a project of{' '}
          <a href="https://www.lawfaremedia.org/" target="_blank" rel="noopener noreferrer">
            Lawfare
          </a>
        </span>
      </div>
    </footer>
  )
}
