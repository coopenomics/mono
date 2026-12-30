#include "intercoop.hpp"

// ── p.ico.link — управление связью и двухуровневая федерация ───────────────
#include "src/link/proposelink.cpp"
#include "src/link/cfmlink.cpp"
#include "src/link/declink.cpp"
#include "src/link/enableapp.cpp"
#include "src/link/proposepause.cpp"
#include "src/link/cfmpause.cpp"
#include "src/link/proposeresume.cpp"
#include "src/link/cfmresume.cpp"
#include "src/link/proposesusp.cpp"
#include "src/link/cfmsusp.cpp"
#include "src/link/declgov.cpp"
#include "src/link/setdegraded.cpp"
#include "src/link/closelink.cpp"

// ── p.ico.clear — он-чейн книга обязательств, клиринг и сверка ────────────
#include "src/clearing/recordoblg.cpp"
#include "src/clearing/fundclearing.cpp"
#include "src/clearing/tickdecay.cpp"
#include "src/clearing/reconcile.cpp"
#include "src/clearing/settle.cpp"

void intercoop::cleanup() {
  require_auth(get_self());
  Cleanup::budget budget;
  Cleanup::report(get_self(), budget);
}
