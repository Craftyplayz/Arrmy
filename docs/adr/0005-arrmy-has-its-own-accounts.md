# Arrmy has its own accounts, not Plex sign-in

The Admin creates each Requester's username and password on the Admin page, and the Admin account comes from environment variables. The old build signed people in with Plex, which tied Arrmy to plex.tv (its friends API was retired in 2026) and could not cover people who only read or listen. One username and password is also what lets Arrmy create the same person's Audiobookshelf and Kavita accounts. Plex stays separate: the Admin shares the Plex server with the person's own Plex account.
