# The Wiring covers every setting the Stack needs

This narrows ADR 0002. Arrmy still does not re-implement the Services' settings pages, but everything the Stack needs to work (root folders, download clients, indexer links, webhooks, quality and language rules, each app's login) is set by the Wiring through the APIs, so the Admin never has to open an app's settings to make a Request flow. The apps' own pages stay for anything else, linked from the Admin page.
