// Lets Radon's plugin have its scripts translated on Studio's own site.
#pragma once

void startTrust();
#ifdef RADON_TESTS
bool trustCheck(const char* url, bool external); // Studio's own function, with ours in it
#endif
