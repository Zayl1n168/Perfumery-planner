#include "book.h"
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <ctime>
#include <dirent.h>
#include <strings.h>
#include <vector>
#ifdef __3DS__
#include <3ds.h>
#else
#include <chrono>
#endif

const char* const TIERS[3] = {"Top", "Heart", "Base"};
const char* const FAMILIES[] = {"Aldehydic", "Amber", "Animalic", "Aquatic", "Aromatic", "Balsamic", "Boozy", "Chocolate", "Citrus", "Coconut", "Coffee", "Earthy", "Floral", "Fresh", "Fruity", "Gourmand", "Green", "Herbal", "Honey", "Leather", "Marine", "Metallic", "Mossy", "Musky", "Nutty", "Oriental", "Ozonic", "Powdery", "Resinous", "Rummy", "Salty", "Smoky", "Soapy", "Spicy", "Sweet", "Tobacco", "Tropical", "Vanilla", "Warm Spicy", "White Floral", "Woody"};
const int FAMILY_COUNT = sizeof FAMILIES / sizeof *FAMILIES;

static bool exists(const std::string& p) {
    FILE* f = fopen(p.c_str(), "rb");
    if (f) fclose(f);
    return f != nullptr;
}

std::string Book::text(json_t* o, const char* key) {
    const char* s = json_string_value(json_object_get(o, key));
    return s ? s : "";
}

double Book::number(json_t* o, const char* key) {
    json_t* v = json_object_get(o, key);
    double d = json_is_string(v) ? atof(json_string_value(v)) : json_number_value(v);
    return std::isfinite(d) && d > 0 ? d : 0;
}

bool Book::flag(json_t* o, const char* key) { return json_is_true(json_object_get(o, key)); }

void Book::setText(json_t* o, const char* key, const std::string& v) {
    json_object_set_new(o, key, json_string(v.c_str()));
}

void Book::setNumber(json_t* o, const char* key, double v) {
    if (!(v > 0)) v = 0;
    if (v > 99999) v = 99999;
    json_object_set_new(o, key, json_real(std::round(v * 1e6) / 1e6));
}

json_t* Book::items(json_t* formula) {
    json_t* c = json_object_get(formula, "composition");
    if (!json_is_array(c)) {
        json_object_set_new(formula, "composition", json_array());
        c = json_object_get(formula, "composition");
    }
    return c;
}

void Book::setFlag(json_t* o, const char* key, bool v) { json_object_set_new(o, key, json_boolean(v)); }

// 20 random letters & digits, the same shape as Firestore's own IDs.
std::string Book::newId() {
    static const char chars[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    static uint64_t state = 0;
    std::string id;
    for (int i = 0; i < 20; i++) {
#ifdef __3DS__
        uint64_t t = svcGetSystemTick() ^ (osGetTime() << 20);
#else
        uint64_t t = std::chrono::high_resolution_clock::now().time_since_epoch().count();
#endif
        state += t + 0x9E3779B97F4A7C15ull;         // splitmix64, stirred with the clock
        uint64_t z = state;
        z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ull;
        z = (z ^ (z >> 27)) * 0x94D049BB133111EBull;
        id += chars[(z ^ (z >> 31)) % 62];
    }
    return id;
}

void Book::touch(json_t* f) {
    json_object_set_new(f, "_pending", json_true());
    json_object_set_new(f, "_edit", json_integer(json_integer_value(json_object_get(f, "_edit")) + 1));
}

json_t* Book::add(bool accord) {
    json_t* f = json_pack("{s:s, s:f, s:s, s:s, s:b, s:[], s:s, s:f, s:n, s:s, s:s}",
        "name", "New formula", "baseAmount", 0.0, "creationType", "Original", "inspiredName", "",
        "isAccord", accord, "composition", "concentration", "", "bottleCost", 0.0, "pyramid",
        "description", "", "gender", "");
    setText(f, "_id", newId());
    setFlag(f, "_new", true);
    setFlag(f, "public", false);
    setText(f, "publicVisibility", "full");
    touch(f);
    json_array_insert_new(formulas, 0, f);
    return f;
}

json_t* Book::addItem(json_t* formula) {
    json_t* i = json_pack("{s:s, s:s, s:f, s:s, s:b}", "type", "Top", "name", "", "ml", 0.0,
                          "category", "Floral", "fixative", 0);
    json_array_append_new(items(formula), i);
    return i;
}

Totals Book::totals(json_t* formula) {
    Totals t = {};
    size_t i; json_t* c;
    json_array_foreach(items(formula), i, c) {
        double ml = number(c, "ml");
        t.oils += ml;
        for (int k = 0; k < 3; k++) if (text(c, "type") == TIERS[k]) t.tier[k] += ml;
    }
    t.all = t.oils + number(formula, "baseAmount");
    return t;
}

// Accepts { formulas: [...] } or a bare [...], like the website does.
json_t* Book::read(const std::string& path, json_t** rootOut) const {
    json_t* root = json_load_file(path.c_str(), 0, nullptr);
    json_t* list = json_is_array(root) ? root : json_object_get(root, "formulas");
    json_t* out = nullptr;
    if (json_is_array(list)) {
        out = json_array();
        size_t i, k; json_t *f, *c;
        json_array_foreach(list, i, f) {
            if (!json_is_object(f)) continue;
            json_t* comp = items(f);
            for (k = json_array_size(comp); k-- > 0;) {
                c = json_array_get(comp, k);
                if (!json_is_object(c)) json_array_remove(comp, k);
            }
            json_array_append(out, f);
        }
    }
    if (rootOut && out) *rootOut = root; else json_decref(root);
    return out;
}

bool Book::load() {
    // formulas.bak is the previous save; it is used if power was lost mid-save.
    bool damaged = false;
    for (const char* n : {"formulas.json", "formulas.tmp", "formulas.bak"}) {
        json_t* root = nullptr;
        json_t* list = read(file(n), &root);
        if (list) {
            json_decref(formulas);
            formulas = list;
            size_t i; json_t* f;
            json_array_foreach(formulas, i, f)
                if (text(f, "_id").empty()) { setText(f, "_id", newId()); setFlag(f, "_new", true); touch(f); }
            owner = text(root, "_owner");
            if (json_is_array(json_object_get(root, "_deleted"))) {
                json_decref(deleted);
                deleted = json_incref(json_object_get(root, "_deleted"));
            }
            json_decref(root);
            break;
        }
        if (!strcmp(n, "formulas.json") && exists(file(n))) {
            damaged = true;     // never overwrite it: set it aside so it can be rescued on a computer
            char bad[40];
            snprintf(bad, sizeof bad, "formulas-%ld.damaged", (long)time(nullptr));
            rename(file(n).c_str(), file(bad).c_str());
        }
    }
    return !damaged;
}

bool Book::save() {
    char when[32];
    time_t now = time(nullptr);
    strftime(when, sizeof when, "%Y-%m-%dT%H:%M:%S.000Z", gmtime(&now));
    json_t* root = json_pack("{s:s, s:s, s:s, s:O, s:O}", "source", "L'Atelier", "exportedAt", when,
                             "_owner", owner.c_str(), "_deleted", deleted, "formulas", formulas);
    const std::string tmp = file("formulas.tmp"), main = file("formulas.json"), bak = file("formulas.bak");
    int err = json_dump_file(root, tmp.c_str(), JSON_INDENT(2) | JSON_REAL_PRECISION(10));
    json_decref(root);
    if (err) return false;
    // The SD card can't rename onto an existing file, so step the old one aside first.
    if (exists(main)) {
        ::remove(bak.c_str());
        if (rename(main.c_str(), bak.c_str())) return false;
    }
    return rename(tmp.c_str(), main.c_str()) == 0;
}

int Book::importFiles() {
    std::vector<std::string> found;
    if (DIR* d = opendir(dir.c_str())) {
        while (dirent* e = readdir(d)) {
            std::string n = e->d_name;
            if (n.size() > 5 && n[0] != '.' && !strcasecmp(n.c_str() + n.size() - 5, ".json") &&
                strcasecmp(n.c_str(), "formulas.json")) found.push_back(n);
        }
        closedir(d);
    }
    int added = 0;
    std::vector<std::string> done;
    for (const std::string& n : found) {
        json_t* list = read(file(n.c_str()));
        if (!list) continue;
        added += json_array_size(list);
        size_t i; json_t* f;
        json_array_foreach(list, i, f) {            // imports are always new, private copies
            for (const char* k : {"_rev", "_base", "_edit"}) json_object_del(f, k);
            setText(f, "_id", newId());
            setFlag(f, "_new", true);
            setFlag(f, "public", false);
            setText(f, "publicVisibility", "full");
            touch(f);
        }
        json_array_extend(formulas, list);
        json_decref(list);
        done.push_back(n);
    }
    // Only retire the files once their formulas are safely saved.
    if (!done.empty() && save())
        for (const std::string& n : done) {
            const std::string to = file((n + ".imported").c_str());
            ::remove(to.c_str());
            rename(file(n.c_str()).c_str(), to.c_str());
        }
    return added;
}

json_t* Book::find(const std::string& id) const {
    size_t i; json_t* f;
    json_array_foreach(formulas, i, f) if (text(f, "_id") == id) return f;
    return nullptr;
}

void Book::remove(json_t* formula) {
    size_t i; json_t* f;
    json_array_foreach(formulas, i, f) if (f == formula) {
        // Always queue it: even a "new" formula may be reaching the server right now.
        json_array_append_new(deleted, json_string(text(f, "_id").c_str()));
        json_array_remove(formulas, i);
        return;
    }
}

void Book::clear() {
    json_array_clear(formulas);
    json_array_clear(deleted);
    owner.clear();
    for (const char* n : {"formulas.json", "formulas.tmp", "formulas.bak"}) ::remove(file(n).c_str());
}

int Book::pendingCount() const {
    int n = 0;
    size_t i; json_t* f;
    json_array_foreach(formulas, i, f) n += flag(f, "_pending");
    json_array_foreach(deleted, i, f) n++;
    return n;
}

json_t* Book::makeJob(json_t* except) const {
    json_t* up = json_array();
    size_t i; json_t* f;
    json_array_foreach(formulas, i, f)
        if (f != except && flag(f, "_pending")) json_array_append_new(up, json_deep_copy(f));
    return json_pack("{s:o, s:o}", "upload", up, "delete", json_deep_copy(deleted));
}

// result: { uploaded: [{_id, _edit, _rev, _base}], deleted: [id], formulas: [...] (if the download worked) }
void Book::merge(json_t* result, json_t* open) {
    size_t i, k; json_t *r, *f;
    json_array_foreach(json_object_get(result, "uploaded"), i, r) {
        if (!(f = find(text(r, "_id")))) continue;
        json_object_del(f, "_new");
        json_object_set(f, "_rev", json_object_get(r, "_rev"));
        json_object_set(f, "_base", json_object_get(r, "_base"));
        if (json_equal(json_object_get(f, "_edit"), json_object_get(r, "_edit"))) json_object_del(f, "_pending");
    }
    json_array_foreach(json_object_get(result, "deleted"), i, r)
        for (k = json_array_size(deleted); k-- > 0;)
            if (json_equal(json_array_get(deleted, k), r)) json_array_remove(deleted, k);

    json_t* server = json_object_get(result, "formulas");
    if (!json_is_array(server)) return;
    json_t* merged = json_array();
    json_array_foreach(formulas, i, f) {            // unsent work stays on top, untouched
        if (!flag(f, "_pending")) continue;
        json_array_append(merged, f);
    }
    json_array_foreach(server, i, r) {
        bool gone = false;
        json_t* d;
        json_array_foreach(deleted, k, d) gone |= text(r, "_id") == json_string_value(d);
        f = find(text(r, "_id"));
        if (gone || (f && flag(f, "_pending"))) continue;
        if (f) {                                    // update in place: the screen may be showing it
            json_object_clear(f);
            json_object_update(f, r);
            json_array_append(merged, f);
        } else json_array_append(merged, r);
    }
    json_array_foreach(formulas, i, f)              // deleted elsewhere while open here: keep it for now
        if (f == open && !flag(f, "_pending")) {
            bool kept = false;
            json_array_foreach(merged, k, r) kept |= r == f;
            if (!kept) json_array_append(merged, f);
        }
    json_decref(formulas);
    formulas = merged;
}
