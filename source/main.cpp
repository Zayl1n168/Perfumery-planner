// Fragrance Maker: the L'Atelier perfumery planner for Nintendo 3DS.
// Top screen: the formula you're looking at. Bottom screen: everything you can press.
#include <3ds.h>
#include <citro2d.h>
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <string>
#include <sys/stat.h>
#include <vector>
#include "book.h"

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
enum Screen { LIST, FORMULA, ITEM };
struct Row { std::string name, value; int tier; bool dim; };
struct Button { std::string text; u32 key; float x, w; };

static Book book(FOLDER);
static Screen screen = LIST;
static int sel[3], scroll[3];               // one cursor per screen
static bool dirty = false;
static int idle = 0;                        // frames since the last change
static std::string message;
static int messageFrames = 0;
static std::string question;                // when set, a yes/no box is open
static std::vector<Row> rows;
static std::vector<Button> buttons;

static const float ROW_H = 30, LIST_Y = 28;
static const int VISIBLE = 5;

static json_t* formula() { return book.at(sel[LIST]); }
static json_t* item() { return json_array_get(Book::items(formula()), sel[FORMULA] - 2); }
static void say(const std::string& s) { message = s; messageFrames = 200; }
static void changed() { dirty = true; idle = 0; }

static void go(Screen s, int row = 0) { screen = s; sel[s] = row; scroll[s] = 0; }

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

static void buildScreen() {
    rows.clear();
    buttons.clear();
    if (screen == LIST) {
        for (int i = 0; i < book.size(); i++)
            rows.push_back({nameOf(book.at(i), "Untitled"), amount(Book::totals(book.at(i)).all), -1, false});
        buttons = {{"\uE003 New", KEY_Y, 6, 72}, {"\uE002 Delete", KEY_X, 82, 76}, {"\uE001 Import", KEY_B, 162, 76}, {"\uE000 Open", KEY_A, 242, 72}};
    } else if (screen == FORMULA) {
        rows.push_back({"Name", nameOf(formula(), "Untitled"), -1, true});
        rows.push_back({"Carrier / base", amount(Book::number(formula(), "baseAmount")), -1, true});
        size_t i; json_t* c;
        json_array_foreach(Book::items(formula()), i, c)
            rows.push_back({nameOf(c, "Unnamed"), amount(Book::number(c, "ml")), tierOf(c), false});
        buttons = {{"\uE001 Back", KEY_B, 6, 72}, {"\uE002 Remove", KEY_X, 82, 78}, {"\uE003 Add", KEY_Y, 164, 74}, {"\uE000 Edit", KEY_A, 242, 72}};
    } else {
        json_t* c = item();
        rows.push_back({"Name", nameOf(c, "Unnamed"), -1, true});
        rows.push_back({"Amount", amount(Book::number(c, "ml")), -1, true});
        rows.push_back({"Layer", TIERS[tierOf(c)], tierOf(c), true});
        rows.push_back({"Scent family", Book::text(c, "category"), -1, true});
        rows.push_back({"Fixative", Book::flag(c, "fixative") ? "Yes" : "No", -1, true});
        buttons = {{"\uE001 Back", KEY_B, 6, 72}, {"\uE002 Remove", KEY_X, 82, 78}, {"\uE000 Change", KEY_A, 230, 84}};
    }
    int n = rows.size();
    sel[screen] = std::max(0, std::min(sel[screen], n - 1));
    int& s = scroll[screen];
    s = std::max(0, std::min(s, std::max(0, n - VISIBLE)));
}

static void keepInView() {
    int& s = scroll[screen];
    if (sel[screen] < s) s = sel[screen];
    if (sel[screen] >= s + VISIBLE) s = sel[screen] - VISIBLE + 1;
}

// ---------- typing ----------
static bool typeText(const char* hint, std::string& value) {
    static SwkbdState kb;
    char out[256];
    swkbdInit(&kb, SWKBD_TYPE_NORMAL, 2, 60);
    swkbdSetHintText(&kb, hint);
    swkbdSetInitialText(&kb, value.c_str());
    swkbdSetValidation(&kb, SWKBD_NOTEMPTY_NOTBLANK, 0, 0);
    if (swkbdInputText(&kb, out, sizeof out) != SWKBD_BUTTON_CONFIRM) return false;
    value = out;
    return true;
}

static bool typeNumber(const char* hint, double& value) {
    static SwkbdState kb;
    char out[32];
    swkbdInit(&kb, SWKBD_TYPE_NUMPAD, 2, 9);
    swkbdSetNumpadKeys(&kb, L'.', 0);
    swkbdSetHintText(&kb, hint);
    swkbdSetInitialText(&kb, value > 0 ? amount(value, "").c_str() : "");
    swkbdSetValidation(&kb, SWKBD_NOTEMPTY_NOTBLANK, 0, 0);
    if (swkbdInputText(&kb, out, sizeof out) != SWKBD_BUTTON_CONFIRM) return false;
    char* end;
    double v = strtod(out, &end);
    if (end == out || *end) { say("That isn't a number."); return false; }
    value = v;
    return true;
}

static void editText(json_t* o, const char* hint) {
    std::string v = Book::text(o, "name");
    if (typeText(hint, v)) { Book::setText(o, "name", v); changed(); }
}

static void editNumber(json_t* o, const char* key) {
    double v = Book::number(o, key);
    if (typeNumber("Amount in mL", v)) { Book::setNumber(o, key, v); changed(); }
}

static void nudge(json_t* o, const char* key, double by) {
    Book::setNumber(o, key, Book::number(o, key) + by);
    changed();
}

// ---------- actions ----------
static void doImport() {
    int n = book.importFiles();
    if (n) { changed(); say("Imported " + std::to_string(n) + (n == 1 ? " formula." : " formulas.")); }
    else say("No export found in 3ds/FragranceMaker");
}

static void removeAsked() {
    if (screen == LIST) { book.remove(sel[LIST]); say("Formula deleted."); }
    else {
        json_array_remove(Book::items(formula()), sel[FORMULA] - 2);
        screen = FORMULA;
        say("Ingredient removed.");
    }
    changed();
}

static void adjust(int dir, bool big);

static void press(u32 key) {
    int row = sel[screen];
    if (screen == LIST) {
        if (key & KEY_Y) {
            std::string n;
            if (typeText("Formula name", n)) {
                Book::setText(book.add(), "name", n);
                changed();
                sel[LIST] = book.size() - 1;
                keepInView();
                go(FORMULA, 1);
            }
        } else if (key & KEY_B) doImport();
        else if (!book.size()) return;
        else if (key & KEY_A) go(FORMULA);
        else if (key & KEY_X) question = "Delete \"" + nameOf(formula(), "Untitled") + "\"?";
    } else if (screen == FORMULA) {
        if (key & KEY_B) screen = LIST;
        else if (key & KEY_Y) {
            std::string n;
            if (typeText("Ingredient name", n)) {
                Book::setText(Book::addItem(formula()), "name", n);
                changed();
                sel[FORMULA] = json_array_size(Book::items(formula())) + 1;
                keepInView();
                go(ITEM, 1);
            }
        } else if (key & KEY_X) {
            if (row >= 2) question = "Remove \"" + nameOf(item(), "Unnamed") + "\"?";
            else say("Pick an ingredient to remove.");
        } else if (key & KEY_A) {
            if (row == 0) editText(formula(), "Formula name");
            else if (row == 1) editNumber(formula(), "baseAmount");
            else go(ITEM, 1);
        }
    } else {
        if (key & KEY_B) screen = FORMULA;
        else if (key & KEY_X) question = "Remove \"" + nameOf(item(), "Unnamed") + "\"?";
        else if (key & KEY_A) {
            if (row == 0) editText(item(), "Ingredient name");
            else if (row == 1) editNumber(item(), "ml");
            else adjust(1, false);
        }
    }
}

// Left / right on a row: one drop at a time for amounts, next choice for the rest.
static void adjust(int dir, bool big) {
    double by = dir * (big ? 1.0 : DROP);
    int row = sel[screen];
    if (screen == FORMULA) {
        if (row == 1) nudge(formula(), "baseAmount", dir * (big ? 10.0 : 1.0));
        else if (row >= 2) nudge(item(), "ml", by);
    } else if (screen == ITEM) {
        json_t* c = item();
        if (row == 1) nudge(c, "ml", by);
        else if (big) return;
        else if (row == 2) { Book::setText(c, "type", TIERS[(tierOf(c) + dir + 3) % 3]); changed(); }
        else if (row == 3) {
            int at = 0;
            for (int i = 0; i < FAMILY_COUNT; i++) if (Book::text(c, "category") == FAMILIES[i]) at = i;
            Book::setText(c, "category", FAMILIES[(at + dir + FAMILY_COUNT) % FAMILY_COUNT]);
            changed();
        } else if (row == 4) {
            json_object_set_new(c, "fixative", json_boolean(!Book::flag(c, "fixative")));
            changed();
        }
    }
}

// ---------- input ----------
static const float YES_X = 50, NO_X = 170, ASK_Y = 128, ASK_W = 100, ASK_H = 34;

static void handleInput() {
    u32 down = hidKeysDown(), repeat = hidKeysDownRepeat();
    touchPosition t;
    hidTouchRead(&t);
    bool tap = down & KEY_TOUCH;
    auto inside = [&](float x, float y, float w, float h) { return t.px >= x && t.px < x + w && t.py >= y && t.py < y + h; };

    if (!question.empty()) {
        if ((down & KEY_A) || (tap && inside(YES_X, ASK_Y, ASK_W, ASK_H))) { question.clear(); removeAsked(); }
        else if ((down & KEY_B) || (tap && inside(NO_X, ASK_Y, ASK_W, ASK_H))) question.clear();
        return;
    }

    if (tap) {
        for (const Button& b : buttons)
            if (inside(b.x, 206, b.w, 30)) { press(b.key); return; }
        int r = (t.py - LIST_Y) / ROW_H;
        if (t.py >= LIST_Y && r < VISIBLE && scroll[screen] + r < (int)rows.size()) {
            r += scroll[screen];
            bool again = r == sel[screen];
            sel[screen] = r;
            // The ends of a changeable row are - and +
            bool steps = (screen == FORMULA && r >= 1) || (screen == ITEM && r >= 1);
            if (steps && t.px >= 284) adjust(1, false);
            else if (steps && t.px >= 160 && t.px < 194) adjust(-1, false);
            else if (again || (screen != LIST && !(screen == ITEM && r >= 2))) press(KEY_A);
        }
        return;
    }

    int n = rows.size();
    if (n && (repeat & KEY_DOWN)) { sel[screen] = (sel[screen] + 1) % n; keepInView(); }
    else if (n && (repeat & KEY_UP)) { sel[screen] = (sel[screen] + n - 1) % n; keepInView(); }
    else if (repeat & KEY_RIGHT) adjust(1, false);
    else if (repeat & KEY_LEFT) adjust(-1, false);
    else if (repeat & KEY_R) adjust(1, true);
    else if (repeat & KEY_L) adjust(-1, true);
    else if (down & (KEY_A | KEY_B | KEY_X | KEY_Y)) press(down);
}

// ---------- drawing ----------
static void drawTop() {
    rect(0, 0, 400, 26, INK);
    label("L'Atelier", 12, 4, 0.55f, CARD);
    label(dirty ? "Saving..." : std::to_string(book.size()) + (book.size() == 1 ? " formula" : " formulas"), 388, 5, 0.45f, LINE, 0, RIGHT);

    json_t* f = formula();
    if (!f) {
        label("Your formula book is empty", 200, 84, 0.7f, INK, 0, CENTER);
        label("Press \uE003 to write your first formula, or \uE001 to import", 200, 116, 0.48f, SOFT, 0, CENTER);
        label("an export from the website.", 200, 132, 0.48f, SOFT, 0, CENTER);
        return;
    }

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

    // Ingredients in two columns; scrolls to keep the selected one visible
    json_t* list = Book::items(f);
    int n = json_array_size(list), first = 0, cur = screen == LIST ? -1 : sel[FORMULA] - 2;
    const int PAGE = 12;
    if (cur >= PAGE) first = cur / PAGE * PAGE;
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

static void drawBottom() {
    std::string title = screen == LIST ? "Your formulas" : screen == FORMULA ? "Edit formula" : "Edit ingredient";
    label(title, 10, 5, 0.52f, INK);
    if ((int)rows.size() > VISIBLE)
        label(std::to_string(sel[screen] + 1) + " of " + std::to_string(rows.size()), 310, 6, 0.45f, SOFT, 0, RIGHT);

    for (int i = scroll[screen]; i < std::min((int)rows.size(), scroll[screen] + VISIBLE); i++) {
        const Row& r = rows[i];
        float y = LIST_Y + (i - scroll[screen]) * ROW_H;
        bool on = i == sel[screen];
        rect(6, y, 308, ROW_H - 2, on ? PICK : CARD);
        if (r.tier >= 0) rect(14, y + 10, 8, 8, TIER_COLOR[r.tier]);
        float nx = r.tier >= 0 ? 28 : 14;
        bool steps = screen != LIST && i >= 1;
        if (steps) {
            label(r.name, nx, y + 6, 0.5f, r.dim ? SOFT : INK, 158 - nx);
            rect(160, y + 2, 32, ROW_H - 6, LINE);
            rect(170, y + 13, 12, 2, INK);
            rect(280, y + 2, 32, ROW_H - 6, LINE);
            rect(290, y + 13, 12, 2, INK);
            rect(295, y + 8, 2, 12, INK);
            label(r.value, 236, y + 6, 0.5f, INK, 84, CENTER);
        } else if (screen == LIST) {
            label(r.value, 306, y + 7, 0.45f, SOFT, 0, RIGHT);
            label(r.name, nx, y + 5, 0.55f, INK, 210);
        } else {
            label(r.name, nx, y + 6, 0.5f, SOFT);
            label(r.value, 306, y + 6, 0.5f, INK, 220, RIGHT);
        }
    }
    if (rows.empty()) label("Nothing here yet", 160, 90, 0.55f, SOFT, 0, CENTER);

    std::string hint = message;
    if (!messageFrames) {
        int row = sel[screen];
        hint = screen == LIST ? "START: quit" :
            screen == FORMULA && row == 1 ? "< > 1 mL     L R 10 mL     \uE000 type it" :
            (screen == FORMULA && row >= 2) || (screen == ITEM && row == 1) ? "< > one drop     L R 1 mL     \uE000 " + std::string(screen == ITEM ? "type it" : "details") :
            screen == ITEM && row >= 2 ? "< > change" : "\uE000 rename";
    }
    label(hint, 160, 183, 0.45f, messageFrames ? AMBER : SOFT, 308, CENTER);

    for (const Button& b : buttons) {
        bool main = b.key == KEY_A;
        rect(b.x, 206, b.w, 30, main ? INK : LINE);
        label(b.text, b.x + b.w / 2, 213, 0.47f, main ? CARD : INK, b.w - 4, CENTER);
    }

    if (!question.empty()) {
        rect(0, 0, 320, 240, C2D_Color32(10, 9, 6, 150));
        rect(24, 70, 272, 104, CARD);
        label(question, 160, 88, 0.55f, INK, 252, CENTER);
        rect(YES_X, ASK_Y, ASK_W, ASK_H, RED);
        label("\uE000 Yes", YES_X + ASK_W / 2, ASK_Y + 9, 0.5f, CARD, 0, CENTER);
        rect(NO_X, ASK_Y, ASK_W, ASK_H, LINE);
        label("\uE001 Keep it", NO_X + ASK_W / 2, ASK_Y + 9, 0.5f, INK, 0, CENTER);
    }
}

int main() {
    gfxInitDefault();
    C3D_Init(C3D_DEFAULT_CMDBUF_SIZE);
    C2D_Init(C2D_DEFAULT_MAX_OBJECTS);
    C2D_Prepare();
    C3D_RenderTarget* top = C2D_CreateScreenTarget(GFX_TOP, GFX_LEFT);
    C3D_RenderTarget* bottom = C2D_CreateScreenTarget(GFX_BOTTOM, GFX_LEFT);
    textBuf = C2D_TextBufNew(8192);
    hidSetRepeatParameters(20, 5);

    mkdir("sdmc:/3ds", 0777);
    mkdir(FOLDER, 0777);
    if (!book.load()) {
        say("Save file was damaged. Loaded the backup.");
        messageFrames = 900;
    }

    while (aptMainLoop()) {
        hidScanInput();
        if (hidKeysDown() & KEY_START) break;
        buildScreen();
        handleInput();
        buildScreen();
        if (messageFrames) messageFrames--;
        if (dirty && ++idle > 60) saveNow();        // a second after the last change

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
    saveNow();

    C2D_TextBufDelete(textBuf);
    C2D_Fini();
    C3D_Fini();
    gfxExit();
    return 0;
}
