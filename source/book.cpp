#include "book.h"
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <ctime>
#include <dirent.h>
#include <strings.h>
#include <vector>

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

json_t* Book::add() {
    json_t* f = json_pack("{s:s, s:f, s:s, s:s, s:b, s:[], s:s, s:f, s:n, s:s, s:s}",
        "name", "New formula", "baseAmount", 0.0, "creationType", "Original", "inspiredName", "",
        "isAccord", 0, "composition", "concentration", "", "bottleCost", 0.0, "pyramid",
        "description", "", "gender", "");
    json_array_append_new(formulas, f);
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
json_t* Book::read(const std::string& path) const {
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
    json_decref(root);
    return out;
}

bool Book::load() {
    // formulas.bak is the previous save; it is used if power was lost mid-save.
    bool damaged = false;
    for (const char* n : {"formulas.json", "formulas.tmp", "formulas.bak"}) {
        json_t* list = read(file(n));
        if (list) {
            json_decref(formulas);
            formulas = list;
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
    json_t* root = json_pack("{s:s, s:s, s:O}", "source", "L'Atelier", "exportedAt", when, "formulas", formulas);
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
