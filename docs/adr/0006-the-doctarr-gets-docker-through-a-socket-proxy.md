# The Doctarr gets Docker through a socket proxy; Arrmy still gets none

ADR 0001 stands for Arrmy, which faces the internet and never gets Docker access. The Doctarr, a separate container nothing outside the Stack can reach, must restart, recreate and roll back containers to fix Problems by itself, so it reaches Docker through a socket proxy limited to those container operations. It never gets an unrestricted shell on the host. The old Doctarr could only call a fixed list of API fixes and so gave up on anything a restart would have solved.
