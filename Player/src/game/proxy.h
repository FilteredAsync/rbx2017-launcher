// Studio's way to the server on PCs where it cannot go there itself: Windows 7
// and 8 (their own TLS does not get through) and a Studio from before 3.1.0.
// It asks http://localhost./ and https://localhost/, and this passes it on.
#pragma once
#include "base/base.h"

namespace proxy {
bool hold(const string& server, string& problem); // on a worker; again: nothing
void release();
bool held();
}
namespace studio {
bool direct();                                 // it knows the server by its public name
bool point(bool there, string& problem);       // its built-in addresses: the public name, or this PC. Nothing to do: true
}
