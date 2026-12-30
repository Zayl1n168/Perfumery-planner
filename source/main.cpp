// Fragrance Maker: the L'Atelier perfumery planner for Nintendo 3DS.
// Top screen: the formula you're looking at. Bottom screen: everything you can press.
// Formulas live on the SD card and sync with the website's database when signed in.
#include <3ds.h>
#include <citro2d.h>
#include <curl/curl.h>
#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <functional>
#include <malloc.h>
#include <string>
#include <sys/stat.h>
#include <vector>
#include "book.h"
#include "cloud.h"

static const char* const FOLDER = "sdmc:/3ds/FragranceMaker";
static const double DROP = 0.05;          // about 20 drops in 1 mL

// ---------- look ----------
static const u32 BG = C2D_Color32(0xEE, 0xF0, 0xE9, 255), CARD = C2D_Color32(255, 255, 255, 255),
    INK = C2D_Color32(0x22, 0x1D, 0x26, 255), SOFT = C2D_Color32(0x70, 0x6C, 0x60, 255),
    LINE = C2D_Color32(0xDE, 0xDC, 0xCB, 255), AMBER = C2D_Color32(0xA9, 0x76, 0x2E, 255),
    PICK = C2D_Color32(0xF3, 0xE6, 0xD0, 255), RED = C2D_Color32(0xB3, 0x45, 0x2E, 255);
static const u32 TIER_COLOR[3] = {C2D_Color32(0xB8, 0x92, 0x2B, 255), RED, C2D_Color32(0x4C, 0x6B, 0x8A, 255)};

static C2D_TextBuf textBuf;

enum Align { LEFT, CENTER, RIGHT };

static void rect(float x, float y, float w, float h, u32 c) { C2D_DrawRectSolid(x, y, 0, w, h, c); }

// Draws one line of text, shortening it with "..." when it is wider than maxW.
static void label(std::string s, float x, float y, float size, u32 color, float maxW = 0, Align align = LEFT) {
    for (char& ch : s) if (ch == '\n' || ch == '\r' || ch == '\t') ch = ' ';
    C2D_Text t;
    float w = 0;
    bool cut = false;
    for (;;) {
        C2D_TextParse(&t, textBuf, (cut ? s + "..." : s).c_str());
        C2D_TextGetDimensions(&t, size, size, &w, nullptr);
        if (!maxW || w <= maxW || s.empty()) break;
        // drop whole characters (UTF-8 continuation bytes go with their first byte)
        size_t drop = std::max<size_t>(1, (size_t)((w - maxW) / w * s.size() * 0.8f));
        size_t keep = s.size() > drop ? s.size() - drop : 0;
        while (keep > 0 && ((unsigned char)s[keep] & 0xC0) == 0x80) keep--;
        s.resize(keep);
        cut = true;
    }
    if (align == CENTER) x -= w / 2;
    if (align == RIGHT) x -= w;
    C2D_TextOptimize(&t);
    C2D_DrawText(&t, C2D_WithColor, x, y, 0, size, size, color);
}

static std::string amount(double v, const char* unit = " mL") {
    char b[32];
    snprintf(b, sizeof b, "%.3f", v);
    std::string s = b;
    while (s.back() == '0') s.pop_back();
    if (s.back() == '.') s.pop_back();
    return s + unit;
}

// ---------- state ----------
enum Screen { LIST, FORMULA, ITEM, DETAILS, MENU, SIGNIN, SCREENS };
typedef std::function<void()> Action;
struct Row {
    std::string name, value;
    int tier = -1;
    bool soft = false;                      // a field name rather than something you wrote
    Action press;
    std::function<void(int, bool)> step;    // direction, big step
};
struct Button { std::string text; u32 key; float x, w; };
struct Question { std::string text, yes, no; Action onYes, onNo; };

static Book book(FOLDER);
static Cloud cloud(FOLDER);                 // only the worker thread may use it while a task is running
static Screen screen = LIST;
static int sel[SCREENS], scroll[SCREENS];   // one cursor per screen
static bool accords = false;                // which tab of the list is showing
static std::string curId;                   // the formula being looked at
static std::vector<json_t*> shown;          // the list as filtered by the tab
static bool dirty = false, quit = false, leaving = false;
static int idle = 0;                        // frames since the last change
static int retry = 0;                       // frames until unsent changes are tried again
static std::string message;
static int messageFrames = 0;
static Question question;
static std::vector<Row> rows;
static std::vector<Button> buttons;

// Copies of what the worker last reported, safe to draw at any time
static bool online = false;
static std::string who;
static DeviceCode code;
static bool signing = false;
static u64 nextPoll = 0;

static const float ROW_H = 30, LIST_Y = 28;
static const int VISIBLE = 5;

static json_t* formula() { return book.find(curId); }
static json_t* item() { return json_array_get(Book::items(formula()), sel[FORMULA] - 2); }
static bool inFormula() { return screen == FORMULA || screen == ITEM || screen == DETAILS; }
static void say(const std::string& s, int frames = 240) { message = s; messageFrames = frames; }
static void stored() { dirty = true; idle = 0; }
static void changed() { Book::touch(formula()); stored(); }
static void go(Screen s, int row = 0) { screen = s; sel[s] = row; scroll[s] = 0; messageFrames = 0; }

static void saveNow() {
    if (!dirty) return;
    if (book.save()) dirty = false;
    else say("Couldn't save. Check the SD card.");
    idle = 0;                               // on failure, wait a moment and try again
}

static int tierOf(json_t* c) {
    for (int k = 0; k < 3; k++) if (Book::text(c, "type") == TIERS[k]) return k;
    return 0;
}

static std::string nameOf(json_t* o, const char* fallback) {
    std::string s = Book::text(o, "name");
    return s.empty() ? fallback : s;
}

static void ask(const std::string& text, const char* yes, const char* no, Action onYes, Action onNo = nullptr) {
    question = {text, yes, no, onYes, onNo};
}

// ---------- the worker: one online job at a time ----------
struct Task { Thread thread = nullptr; Action work, after; volatile bool done = false; };
static Task task;

static bool busy() { return task.thread != nullptr; }

static bool startTask(Action work, Action after) {
    if (busy()) return false;
    task.work = work;
    task.after = after;
    task.done = false;
    s32 prio = 0x30;
    svcGetThreadPriority(&prio, CUR_THREAD_HANDLE);
    // Lower priority than the screen, so buttons stay responsive
    task.thread = threadCreate([](void*) { task.work(); task.done = true; }, nullptr, 0x20000, prio + 1, -2, false);
    return busy();
}

static void finishTask() {
    if (!busy() || !task.done) return;
    threadJoin(task.thread, U64_MAX);
    threadFree(task.thread);
    task.thread = nullptr;
    Action after = task.after;
    after();
}

static void syncNow() {
    if (!online || busy()) return;
    json_t* job = book.makeJob(inFormula() ? formula() : nullptr);
    json_t** result = new json_t*(nullptr);
    bool started = startTask([=] { *result = cloud.sync(job); }, [=] {
        book.merge(*result, inFormula() ? formula() : nullptr);
        json_decref(*result);
        json_decref(job);
        delete result;
        stored();
        for (int i = 0, n = 0; i < book.size(); i++) {      // keep the cursor on the same formula
            if (Book::flag(book.at(i), "isAccord") != accords) continue;
            if (Book::text(book.at(i), "_id") == curId) sel[LIST] = n;
            n++;
        }
        retry = 60 * 60;
        if (cloud.expired) { online = false; say("Please sign in again from the menu.", 600); }
        else if (!cloud.error.empty()) say(cloud.error, 420);
        else if (cloud.conflicts) say("Changed in two places. Your version was kept as a copy.", 600);
        if (leaving) quit = true;
    });
    if (!started) { json_decref(job); delete result; }
}

// ---------- typing ----------
static bool typeText(const char* hint, std::string& value, int limit = 60, bool optional = false) {
    static SwkbdState kb;
    static char out[1500 * 3 + 1];
    swkbdInit(&kb, SWKBD_TYPE_NORMAL, 2, limit);
    swkbdSetHintText(&kb, hint);
    swkbdSetInitialText(&kb, value.c_str());
    if (!optional) swkbdSetValidation(&kb, SWKBD_NOTEMPTY_NOTBLANK, 0, 0);
    if (limit > 200) swkbdSetFeatures(&kb, SWKBD_MULTILINE | SWKBD_DEFAULT_QWERTY);
    out[0] = 0;
    if (swkbdInputText(&kb, out, sizeof out) != SWKBD_BUTTON_CONFIRM) return false;
    value = out;
    return true;
}

static bool typeNumber(const char* hint, double& value) {
    static SwkbdState kb;
    char out[32] = "";
    std::string start = value > 0 ? amount(value, "") : "";
    swkbdInit(&kb, SWKBD_TYPE_NUMPAD, 2, 9);
    swkbdSetNumpadKeys(&kb, L'.', 0);
    swkbdSetHintText(&kb, hint);
    swkbdSetInitialText(&kb, start.c_str());
    swkbdSetValidation(&kb, SWKBD_NOTEMPTY_NOTBLANK, 0, 0);
    if (swkbdInputText(&kb, out, sizeof out) != SWKBD_BUTTON_CONFIRM) return false;
    char* end;
    double v = strtod(out, &end);
    if (end == out || *end) { say("That isn't a number."); return false; }
    value = v;
    return true;
}

// ---------- rows ----------
static Row textRow(const char* title, json_t* o, const char* key, const char* hint, int limit = 60, bool optional = false) {
    std::string v = Book::text(o, key);
    Row r = {title, v.empty() ? (optional ? "Not set" : "Untitled") : v, -1, true};
    r.press = [=] {
        std::string t = Book::text(o, key);
        if (typeText(hint, t, limit, optional)) { Book::setText(o, key, t); changed(); }
    };
    return r;
}

static Row amountRow(const std::string& title, json_t* o, const char* key, const char* unit, const char* hint, double small, double big) {
    Row r = {title, amount(Book::number(o, key), unit), -1, true};
    r.press = [=] {
        double v = Book::number(o, key);
        if (typeNumber(hint, v)) { Book::setNumber(o, key, v); changed(); }
    };
    r.step = [=](int dir, bool large) { Book::setNumber(o, key, Book::number(o, key) + dir * (large ? big : small)); changed(); };
    return r;
}

// A row that steps through choices; values[i] is stored, labels[i] is shown.
static Row choiceRow(const char* title, json_t* o, const char* key, std::vector<std::string> values, std::vector<std::string> labels) {
    int at = std::find(values.begin(), values.end(), Book::text(o, key)) - values.begin();
    if (at == (int)values.size()) at = 0;
    Row r = {title, labels[at], -1, true};
    r.step = [=](int dir, bool) {
        int n = values.size();
        Book::setText(o, key, values[(at + dir + n) % n]);
        changed();
    };
    return r;
}

static std::string joinNotes(json_t* f, const char* tier) {
    std::string s;
    size_t i; json_t* n;
    json_array_foreach(json_object_get(json_object_get(f, "pyramid"), tier), i, n)
        if (json_is_string(n)) s += (s.empty() ? "" : ", ") + std::string(json_string_value(n));
    return s;
}

static void setNotes(json_t* f, const char* tier, const std::string& typed) {
    json_t* pyramid = json_object();
    bool any = false;
    for (const char* k : {"top", "heart", "base"}) {
        std::string all = (std::string(k) == tier ? typed : joinNotes(f, k)) + ",", one;
        json_t* list = json_array();
        for (char ch : all) {
            if (ch != ',' && ch != '\n') { one += ch; continue; }
            size_t a = one.find_first_not_of(' '), b = one.find_last_not_of(' ');
            if (a != std::string::npos) json_array_append_new(list, json_string(one.substr(a, b - a + 1).c_str()));
            one.clear();
        }
        any |= json_array_size(list) > 0;
        json_object_set_new(pyramid, k, list);
    }
    if (!any) { json_decref(pyramid); pyramid = json_null(); }
    json_object_set_new(f, "pyramid", pyramid);
}

static Row notesRow(const char* title, json_t* f, const char* tier, int color) {
    std::string v = joinNotes(f, tier);
    Row r = {title, v.empty() ? "Not set" : v, color, true};
    r.press = [=] {
        std::string t = joinNotes(f, tier);
        if (typeText("Notes, separated by commas", t, 200, true)) { setNotes(f, tier, t); changed(); }
    };
    return r;
}

// ---------- signing in ----------
static void startSignIn() {
    if (!Cloud::configured()) { say("This build can't sign in. See the README.", 420); return; }
    if (busy()) { say("One moment, still syncing."); return; }
    code = DeviceCode();
    signing = true;
    go(SIGNIN);
    static DeviceCode fresh;
    fresh = DeviceCode();
    static bool ok;
    startTask([] { ok = cloud.startSignIn(fresh); }, [] {
        if (!signing) return;
        if (!ok) { signing = false; screen = MENU; say(cloud.error, 420); return; }
        code = fresh;
        nextPoll = osGetTime() + code.interval * 1000;
    });
}

static void useAccount() {
    book.owner = cloud.uid;
    online = true;
    stored();
    screen = LIST;
    say("Signed in as " + who + ".");
    syncNow();
}

static void signedIn() {
    signing = false;
    who = cloud.name;
    if (book.owner == cloud.uid || !book.size()) { useAccount(); return; }
    auto setAside = [] {                    // never mix or lose formulas: keep them in a file
        char to[96];
        snprintf(to, sizeof to, "%s/kept-%lld.txt", FOLDER, (long long)osGetTime() / 1000);
        dirty = true;
        saveNow();
        if (dirty || rename((std::string(FOLDER) + "/formulas.json").c_str(), to)) { cloud.signOut(); screen = MENU; say("Couldn't save. Check the SD card."); return; }
        book.clear();
        useAccount();
        say("The old formulas are in a kept-*.txt file.", 420);
    };
    if (!book.owner.empty()) { setAside(); return; }        // they belong to somebody else
    screen = LIST;
    int n = book.size();
    ask("Add the " + std::to_string(n) + (n == 1 ? " formula" : " formulas") + " on this 3DS to your account?", "Add", "Keep apart", useAccount, setAside);
}

static void pollSignIn() {
    if (!signing || code.user.empty() || busy() || osGetTime() < nextPoll) return;
    static Cloud::Poll state;
    startTask([] { state = cloud.pollSignIn(code); }, [] {
        nextPoll = osGetTime() + code.interval * 1000;
        if (!signing) { if (state == Cloud::DONE) cloud.signOut(); return; }     // cancelled in the meantime
        if (state == Cloud::DONE) signedIn();
        else if (state == Cloud::FAILED) { signing = false; screen = MENU; say(cloud.error, 420); }
    });
}

static void signOut() {
    if (busy()) { say("One moment, still syncing."); return; }
    int n = book.pendingCount();
    ask(n ? "Sign out? " + std::to_string(n) + " unsent changes will be lost." : "Sign out & clear this 3DS?", "Sign out", "Stay", [] {
        if (busy()) { say("One moment, still syncing."); return; }
        cloud.signOut();
        book.clear();
        online = false;
        dirty = false;
        who.clear();
        screen = LIST;
        say("Signed out. Your formulas are safe online.");
    });
}

// ---------- screens ----------
static void doImport() {
    int n = book.importFiles();
    if (n) { stored(); screen = LIST; say("Imported " + std::to_string(n) + (n == 1 ? " formula." : " formulas.")); syncNow(); }
    else say("No export found in 3ds/FragranceMaker");
}

static const u32 BACK_KEY = KEY_B;

static void buildScreen() {
    rows.clear();
    buttons.clear();
    if (inFormula() && !formula()) screen = LIST;
    if (screen == ITEM && !item()) screen = FORMULA;

    if (screen == LIST) {
        shown.clear();
        for (int i = 0; i < book.size(); i++)
            if (Book::flag(book.at(i), "isAccord") == accords) shown.push_back(book.at(i));
        for (json_t* f : shown) {
            Row r = {nameOf(f, "Untitled"), (Book::flag(f, "_pending") && online ? "not sent   " : "") + amount(Book::totals(f).all)};
            r.press = [] { go(FORMULA); };
            rows.push_back(r);
        }
        buttons = {{"\uE003 New", KEY_Y, 6, 72}, {"\uE002 Delete", KEY_X, 82, 76}, {"\uE001 Menu", KEY_B, 162, 76}, {"\uE000 Open", KEY_A, 242, 72}};
    } else if (screen == FORMULA) {
        json_t* f = formula();
        rows.push_back(textRow("Name", f, "name", "Formula name"));
        rows.push_back(amountRow("Carrier / base", f, "baseAmount", " mL", "Amount in mL", 1, 10));
        size_t i; json_t* c;
        json_array_foreach(Book::items(f), i, c) {
            Row r = amountRow(nameOf(c, "Unnamed"), c, "ml", " mL", "", DROP, 1);
            r.tier = tierOf(c);
            r.soft = false;
            r.press = [] { go(ITEM, 1); };
            rows.push_back(r);
        }
        Row d = {"Details, notes & sharing", ">", -1, true};
        d.press = [] { go(DETAILS); };
        rows.push_back(d);
        buttons = {{"\uE001 Back", KEY_B, 6, 72}, {"\uE002 Remove", KEY_X, 82, 78}, {"\uE003 Add", KEY_Y, 164, 74}, {"\uE000 Edit", KEY_A, 242, 72}};
    } else if (screen == ITEM) {
        json_t* c = item();
        rows.push_back(textRow("Name", c, "name", "Ingredient name"));
        rows.push_back(amountRow("Amount", c, "ml", " mL", "Amount in mL", DROP, 1));
        rows.push_back(choiceRow("Layer", c, "type", {TIERS[0], TIERS[1], TIERS[2]}, {TIERS[0], TIERS[1], TIERS[2]}));
        rows.back().tier = tierOf(c);
        std::vector<std::string> families(FAMILIES, FAMILIES + FAMILY_COUNT);
        rows.push_back(choiceRow("Scent family", c, "category", families, families));
        Row fix = {"Fixative", Book::flag(c, "fixative") ? "Yes" : "No", -1, true};
        fix.step = [=](int, bool) { Book::setFlag(c, "fixative", !Book::flag(c, "fixative")); changed(); };
        rows.push_back(fix);
        buttons = {{"\uE001 Back", KEY_B, 6, 72}, {"\uE002 Remove", KEY_X, 82, 78}, {"\uE000 Change", KEY_A, 230, 84}};
    } else if (screen == DETAILS) {
        json_t* f = formula();
        bool accord = Book::flag(f, "isAccord");
        rows.push_back(textRow("Write-up", f, "description", "The story behind it", 1500, true));
        rows.push_back(choiceRow("Kind", f, "creationType", {"Original", "Inspired"}, {"Original", "Inspired by"}));
        if (Book::text(f, "creationType") == "Inspired") rows.push_back(textRow("Inspired by", f, "inspiredName", "Target fragrance", 60, true));
        if (!accord) {
            rows.push_back(notesRow("Top notes", f, "top", 0));
            rows.push_back(notesRow("Heart notes", f, "heart", 1));
            rows.push_back(notesRow("Base notes", f, "base", 2));
            rows.push_back(choiceRow("Strength", f, "concentration", {"", "Extrait", "EDP", "EDT", "EDC", "EDF"}, {"Not set", "Extrait", "EDP", "EDT", "EDC", "Eau Fraiche"}));
            rows.push_back(choiceRow("Made for", f, "gender", {"", "men", "women", "unisex"}, {"Not set", "Men", "Women", "Unisex"}));
            rows.push_back(amountRow("Bottle cost", f, "bottleCost", "", "Cost in dollars", 0.25, 1));
            rows.back().value = "$" + rows.back().value;
            int at = !Book::flag(f, "public") ? 0 : Book::text(f, "publicVisibility") == "notes" ? 2 : 1;
            static const char* const SHARE[3] = {"Private", "Published", "Notes only"};
            Row p = {"Discovery", SHARE[at], -1, true};
            p.step = [=](int dir, bool) {
                int next = (at + dir + 3) % 3;
                Book::setFlag(f, "public", next > 0);
                Book::setText(f, "publicVisibility", next == 2 ? "notes" : "full");
                changed();
            };
            rows.push_back(p);
        }
        buttons = {{"\uE001 Back", KEY_B, 6, 72}, {"\uE000 Change", KEY_A, 230, 84}};
    } else if (screen == MENU) {
        auto add = [](const std::string& name, const std::string& value, Action a) { Row r = {name, value}; r.press = a; rows.push_back(r); };
        if (online) add("Sync now", busy() ? "Syncing..." : book.pendingCount() ? std::to_string(book.pendingCount()) + " to send" : "Up to date", [] { screen = LIST; syncNow(); });
        else add("Sign in with Google", "", startSignIn);
        add("Import a website export", "From the SD card", doImport);
        if (online) add("Sign out", who, signOut);
        add("Quit", "START", [] { quit = true; });
        buttons = {{"\uE001 Back", KEY_B, 6, 72}, {"\uE000 Choose", KEY_A, 230, 84}};
    } else buttons = {{"\uE001 Cancel", KEY_B, 6, 84}};

    int n = rows.size();
    sel[screen] = std::max(0, std::min(sel[screen], n - 1));
    int& s = scroll[screen];
    s = std::max(0, std::min(s, std::max(0, n - VISIBLE)));
    if (screen == LIST) curId = shown.empty() ? "" : Book::text(shown[sel[LIST]], "_id");
}

static void keepInView() {
    int& s = scroll[screen];
    if (sel[screen] < s) s = sel[screen];
    if (sel[screen] >= s + VISIBLE) s = sel[screen] - VISIBLE + 1;
}

static void newFormula() {
    std::string n;
    if (!typeText(accords ? "Accord name" : "Formula name", n)) return;
    json_t* f = book.add(accords);
    Book::setText(f, "name", n);
    curId = Book::text(f, "_id");
    stored();
    sel[LIST] = scroll[LIST] = 0;           // new formulas go to the top
    go(FORMULA, 1);
}

static void newIngredient() {
    std::string n;
    if (!typeText("Ingredient name", n)) return;
    Book::setText(Book::addItem(formula()), "name", n);
    changed();
    sel[FORMULA] = json_array_size(Book::items(formula())) + 1;
    keepInView();
    go(ITEM, 1);
}

static void removeIngredient() {
    if (!item()) { say("Pick an ingredient to remove."); return; }
    ask("Remove \"" + nameOf(item(), "Unnamed") + "\"?", "Yes", "Keep it", [] {
        json_array_remove(Book::items(formula()), sel[FORMULA] - 2);
        screen = FORMULA;
        changed();
        say("Ingredient removed.");
    });
}

static void removeFormula() {
    std::string id = curId;
    ask("Delete \"" + nameOf(formula(), "Untitled") + "\"?", "Delete", "Keep it", [=] {
        if (json_t* f = book.find(id)) book.remove(f);
        stored();
        say("Formula deleted.");
        syncNow();
    });
}

static void switchTab() { accords = !accords; sel[LIST] = scroll[LIST] = 0; }

static void press(u32 key) {
    if (key & BACK_KEY) {
        if (screen == LIST) go(MENU);
        else if (screen == FORMULA) { screen = LIST; if (Book::flag(formula(), "_pending")) syncNow(); }
        else if (screen == ITEM || screen == DETAILS) screen = FORMULA;
        else { signing = false; screen = screen == SIGNIN ? MENU : LIST; }
    } else if (key & KEY_A) {
        if (rows.empty()) return;
        Row r = rows[sel[screen]];          // a copy: the action may rebuild the rows
        if (r.press) r.press();
        else if (r.step) r.step(1, false);
    } else if (key & KEY_Y) {
        if (screen == LIST) newFormula();
        else if (screen == FORMULA) newIngredient();
    } else if (key & KEY_X) {
        if (screen == LIST && formula()) removeFormula();
        else if (screen == FORMULA || screen == ITEM) removeIngredient();
    }
}

static void adjust(int dir, bool big) {
    if (screen == LIST) { switchTab(); return; }
    if (rows.empty()) return;
    Row r = rows[sel[screen]];
    if (r.step && !(big && !r.press)) r.step(dir, big);
}

// ---------- input ----------
static const float YES_X = 40, NO_X = 166, ASK_Y = 132, ASK_W = 114, ASK_H = 34;

static void handleInput() {
    u32 down = hidKeysDown(), repeat = hidKeysDownRepeat();
    touchPosition t;
    hidTouchRead(&t);
    bool tap = down & KEY_TOUCH;
    auto inside = [&](float x, float y, float w, float h) { return t.px >= x && t.px < x + w && t.py >= y && t.py < y + h; };

    if (!question.text.empty()) {
        Action a;
        if ((down & KEY_A) || (tap && inside(YES_X, ASK_Y, ASK_W, ASK_H))) a = question.onYes;
        else if ((down & KEY_B) || (tap && inside(NO_X, ASK_Y, ASK_W, ASK_H))) a = question.onNo;
        else return;
        question = Question();
        if (a) a();
        return;
    }

    if (tap) {
        for (const Button& b : buttons)
            if (inside(b.x, 206, b.w, 30)) { press(b.key); return; }
        if (screen == LIST && inside(0, 0, 200, 26)) { if ((t.px >= 100) != accords) switchTab(); return; }
        int r = (t.py - LIST_Y) / ROW_H;
        if (t.py >= LIST_Y && r < VISIBLE && scroll[screen] + r < (int)rows.size()) {
            r += scroll[screen];
            bool again = r == sel[screen];
            sel[screen] = r;
            const Row& row = rows[r];
            // The ends of a changeable row are - and +
            if (row.step && t.px >= 280) adjust(1, false);
            else if (row.step && t.px >= 160 && t.px < 194) adjust(-1, false);
            else if (again || (screen != LIST && row.press)) press(KEY_A);
        }
        return;
    }

    int n = rows.size();
    if (n && (repeat & KEY_DOWN)) { sel[screen] = (sel[screen] + 1) % n; keepInView(); }
    else if (n && (repeat & KEY_UP)) { sel[screen] = (sel[screen] + n - 1) % n; keepInView(); }
    else if (screen == LIST && (down & (KEY_L | KEY_R | KEY_LEFT | KEY_RIGHT))) switchTab();
    else if (screen != LIST && (repeat & KEY_RIGHT)) adjust(1, false);
    else if (screen != LIST && (repeat & KEY_LEFT)) adjust(-1, false);
    else if (screen != LIST && (repeat & KEY_R)) adjust(1, true);
    else if (screen != LIST && (repeat & KEY_L)) adjust(-1, true);
    else if (screen == LIST && (down & KEY_SELECT)) { if (online) syncNow(); else go(MENU); }
    else if (down & (KEY_A | KEY_B | KEY_X | KEY_Y)) press(down);
}

// ---------- drawing ----------
static std::string status() {
    if (leaving) return "Sending your changes...";
    if (busy() && !signing) return "Syncing...";
    if (!online) return dirty ? "Saving..." : "On this 3DS only";
    int n = book.pendingCount();
    return n ? std::to_string(n) + " to send" : "Up to date";
}

static void drawSignIn() {
    if (code.user.empty()) { label("Asking Google for a code...", 200, 110, 0.6f, SOFT, 0, CENTER); return; }
    label("On your phone or computer, go to", 200, 44, 0.55f, SOFT, 0, CENTER);
    std::string url = code.url;
    for (const char* p : {"https://", "www."}) if (url.find(p) == 0) url = url.substr(std::string(p).size());
    label(url, 200, 64, 0.8f, AMBER, 380, CENTER);
    label("and enter this code", 200, 98, 0.55f, SOFT, 0, CENTER);
    rect(50, 122, 300, 52, CARD);
    label(code.user, 200, 130, 1.15f, INK, 290, CENTER);
    label("Use the same Google account as the website.", 200, 190, 0.48f, SOFT, 0, CENTER);
}

static void drawFormula(json_t* f) {
    Totals t = Book::totals(f);
    label(nameOf(f, "Untitled"), 14, 32, 0.8f, INK, 372);
    std::string sub = amount(t.all) + " total";
    if (t.all > 0) {
        char b[40];
        snprintf(b, sizeof b, ", %.1f%% materials", t.oils / t.all * 100);
        sub += b;
    }
    std::string conc = Book::text(f, "concentration");
    if (!conc.empty()) sub += ", " + conc;
    if (Book::flag(f, "public")) sub += ", published";
    if (int n = json_integer_value(json_object_get(f, "_editors"))) sub += ", shared with " + std::to_string(n);
    label(sub, 14, 58, 0.48f, SOFT, 372);

    // Top / heart / base balance
    float x = 14;
    rect(14, 78, 372, 8, LINE);
    for (int k = 0; k < 3; k++) {
        float w = t.oils > 0 ? 372 * t.tier[k] / t.oils : 0;
        rect(x, 78, w, 8, TIER_COLOR[k]);
        x += w;
        char b[32];
        snprintf(b, sizeof b, "%s %.0f%%", TIERS[k], t.oils > 0 ? t.tier[k] / t.oils * 100 : 0);
        rect(14 + k * 90, 95, 8, 8, TIER_COLOR[k]);
        label(b, 26 + k * 90, 90, 0.45f, SOFT);
    }

    // Ingredients in two columns; turns the page to keep the selected one visible
    json_t* list = Book::items(f);
    int n = json_array_size(list), first = 0, cur = screen == FORMULA || screen == ITEM ? sel[FORMULA] - 2 : -1;
    const int PAGE = 12;
    if (cur >= PAGE && cur < n) first = cur / PAGE * PAGE;
    if (!n) label("No ingredients yet.", 14, 116, 0.5f, SOFT);
    for (int i = first; i < std::min(n, first + PAGE); i++) {
        json_t* c = json_array_get(list, i);
        int slot = i - first;
        float cx = 14 + (slot / 6) * 190, cy = 112 + (slot % 6) * 17;
        if (i == cur) rect(cx - 4, cy, 186, 17, PICK);
        rect(cx, cy + 5, 6, 6, TIER_COLOR[tierOf(c)]);
        label(nameOf(c, "Unnamed"), cx + 11, cy + 1, 0.45f, INK, 108);
        label(amount(Book::number(c, "ml")), cx + 178, cy + 1, 0.45f, INK, 0, RIGHT);
    }

    std::string foot;
    if (cur >= 0 && cur < n) {
        double ml = Book::number(json_array_get(list, cur), "ml");
        char b[96];
        snprintf(b, sizeof b, "About %.0f drops, %.1f%% of the materials", ml / DROP, t.oils > 0 ? ml / t.oils * 100 : 0);
        foot = b;
    } else if (n > first + PAGE) foot = std::to_string(n - first - PAGE) + " more ingredients. Open the formula to see them.";
    label(foot, 14, 219, 0.45f, SOFT, 372);
}

static void drawTop() {
    rect(0, 0, 400, 26, INK);
    label("L'Atelier", 12, 4, 0.55f, CARD);
    label(status(), 388, 5, 0.45f, LINE, 0, RIGHT);
    if (screen == SIGNIN) { drawSignIn(); return; }
    if (json_t* f = formula()) { drawFormula(f); return; }
    label(accords ? "No accords yet" : "No formulas yet", 200, 84, 0.7f, INK, 0, CENTER);
    label(accords ? "Press \uE003 to blend your first one." : "Press \uE003 to write your first one.", 200, 116, 0.48f, SOFT, 0, CENTER);
    if (!online) label("Sign in from the menu (\uE001) to see the ones on the website.", 200, 134, 0.48f, SOFT, 390, CENTER);
}

static void drawRows() {
    for (int i = scroll[screen]; i < std::min((int)rows.size(), scroll[screen] + VISIBLE); i++) {
        const Row& r = rows[i];
        float y = LIST_Y + (i - scroll[screen]) * ROW_H;
        rect(6, y, 308, ROW_H - 2, i == sel[screen] ? PICK : CARD);
        if (r.tier >= 0) rect(14, y + 10, 8, 8, TIER_COLOR[r.tier]);
        float nx = r.tier >= 0 ? 28 : 14;
        if (r.step) {
            label(r.name, nx, y + 6, 0.5f, r.soft ? SOFT : INK, 158 - nx);
            rect(160, y + 2, 32, ROW_H - 6, LINE);
            rect(170, y + 13, 12, 2, INK);
            rect(280, y + 2, 32, ROW_H - 6, LINE);
            rect(290, y + 13, 12, 2, INK);
            rect(295, y + 8, 2, 12, INK);
            label(r.value, 236, y + 6, 0.5f, INK, 84, CENTER);
        } else if (r.soft) {
            label(r.name, nx, y + 6, 0.5f, SOFT);
            label(r.value, 306, y + 6, 0.5f, INK, 200, RIGHT);
        } else {
            label(r.value, 306, y + 7, 0.45f, SOFT, 130, RIGHT);
            label(r.name, nx, y + 5, 0.55f, INK, 190);
        }
    }
}

static std::string hint() {
    if (messageFrames) return message;
    if (screen == LIST) return online ? "L R switch list     SELECT sync     START quit" : "L R switch list     START quit";
    if (screen == SIGNIN) return "Waiting for you to enter the code";
    if (screen == MENU || rows.empty()) return "";
    const Row& r = rows[sel[screen]];
    if (!r.step) return "";
    if (!r.press) return "< > change";
    if (screen == FORMULA && sel[FORMULA] >= 2) return "< > one drop     L R 1 mL     \uE000 details";
    if (screen == ITEM) return "< > one drop     L R 1 mL     \uE000 type it";
    return screen == FORMULA ? "< > 1 mL     L R 10 mL     \uE000 type it" : "< > 0.25     L R 1     \uE000 type it";
}

static void drawBottom() {
    if (screen == LIST) {
        for (int k = 0; k < 2; k++) {
            bool on = accords == (k == 1);
            label(k ? "Accords" : "Perfumes", 14 + k * 92, 5, 0.52f, on ? INK : SOFT);
            if (on) rect(14 + k * 92, 23, k ? 58 : 66, 2, AMBER);
        }
    } else {
        static const char* const TITLES[SCREENS] = {"", "Edit formula", "Edit ingredient", "Details", "Menu", "Sign in"};
        label(TITLES[screen], 10, 5, 0.52f, INK);
    }
    if ((int)rows.size() > VISIBLE)
        label(std::to_string(sel[screen] + 1) + " of " + std::to_string(rows.size()), 310, 6, 0.45f, SOFT, 0, RIGHT);

    drawRows();
    if (screen == LIST && rows.empty()) label(busy() ? "Fetching from the website..." : "Nothing here yet", 160, 90, 0.55f, SOFT, 0, CENTER);
    label(hint(), 160, 183, 0.45f, messageFrames ? AMBER : SOFT, 308, CENTER);

    for (const Button& b : buttons) {
        bool main = b.key == KEY_A;
        rect(b.x, 206, b.w, 30, main ? INK : LINE);
        label(b.text, b.x + b.w / 2, 213, 0.47f, main ? CARD : INK, b.w - 4, CENTER);
    }

    if (!question.text.empty()) {
        rect(0, 0, 320, 240, C2D_Color32(10, 9, 6, 150));
        rect(14, 62, 292, 118, CARD);
        // Two lines if it needs them, split at a space near the middle
        std::string a = question.text, b;
        if (a.size() > 34) {
            size_t cut = a.rfind(' ', a.size() / 2 + 6);
            if (cut != std::string::npos) { b = a.substr(cut + 1); a.resize(cut); }
        }
        label(a, 160, b.empty() ? 88 : 78, 0.53f, INK, 280, CENTER);
        label(b, 160, 98, 0.53f, INK, 280, CENTER);
        rect(YES_X, ASK_Y, ASK_W, ASK_H, INK);
        label("\uE000 " + question.yes, YES_X + ASK_W / 2, ASK_Y + 9, 0.5f, CARD, 0, CENTER);
        rect(NO_X, ASK_Y, ASK_W, ASK_H, LINE);
        label("\uE001 " + question.no, NO_X + ASK_W / 2, ASK_Y + 9, 0.5f, INK, 0, CENTER);
    }
}

int main() {
    osSetSpeedupEnable(true);               // faster secure connections on a New 3DS
    gfxInitDefault();
    romfsInit();
    C3D_Init(C3D_DEFAULT_CMDBUF_SIZE);
    C2D_Init(C2D_DEFAULT_MAX_OBJECTS);
    C2D_Prepare();
    C3D_RenderTarget* top = C2D_CreateScreenTarget(GFX_TOP, GFX_LEFT);
    C3D_RenderTarget* bottom = C2D_CreateScreenTarget(GFX_BOTTOM, GFX_LEFT);
    textBuf = C2D_TextBufNew(8192);
    hidSetRepeatParameters(20, 5);

    const u32 NET_SIZE = 0x100000;
    u32* netMemory = (u32*)memalign(0x1000, NET_SIZE);
    bool network = netMemory && R_SUCCEEDED(socInit(netMemory, NET_SIZE));
    curl_global_init(CURL_GLOBAL_DEFAULT);

    mkdir("sdmc:/3ds", 0777);
    mkdir(FOLDER, 0777);
    if (!book.load()) say("Save file was damaged. Loaded the backup.", 900);
    cloud.loadSession();
    if (cloud.signedIn() && (book.owner == cloud.uid || (book.owner.empty() && !book.size()))) {
        book.owner = cloud.uid;
        who = cloud.name;
        online = true;
        syncNow();
    }

    while (aptMainLoop() && !quit) {
        hidScanInput();
        if (hidKeysDown() & KEY_START) {
            // Send unsent work first; pressing START again quits without waiting
            if (leaving || !online || !book.pendingCount()) break;
            screen = LIST;
            leaving = true;
        }
        finishTask();
        if (leaving && !busy()) { if (book.pendingCount()) syncNow(); else break; }
        pollSignIn();
        buildScreen();
        if (!leaving) handleInput();
        buildScreen();
        if (messageFrames) messageFrames--;
        if (dirty && ++idle > 60) saveNow();        // a second after the last change
        if (retry) retry--;
        else if (online && !inFormula() && book.pendingCount()) { retry = 60 * 60; syncNow(); }

        C2D_TextBufClear(textBuf);
        C3D_FrameBegin(C3D_FRAME_SYNCDRAW);
        C2D_TargetClear(top, BG);
        C2D_SceneBegin(top);
        drawTop();
        C2D_TargetClear(bottom, BG);
        C2D_SceneBegin(bottom);
        drawBottom();
        C3D_FrameEnd(0);
    }

    saveNow();                              // before anything slow
    if (busy()) {
        cloud.cancel = true;
        threadJoin(task.thread, 5000000000ull);
    }
    curl_global_cleanup();
    if (network) socExit();
    C2D_TextBufDelete(textBuf);
    C2D_Fini();
    C3D_Fini();
    romfsExit();
    gfxExit();
    return 0;
}
