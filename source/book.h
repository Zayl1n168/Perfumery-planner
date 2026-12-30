// The formula book: a list of formulas kept in the same JSON format that the
// website's "Export All" and "Import Formulas" buttons use. The JSON objects are
// edited in place, so fields the 3DS app doesn't show (write-up, pyramid...) survive.
#pragma once
#include <jansson.h>
#include <string>

extern const char* const TIERS[3];
extern const char* const FAMILIES[];
extern const int FAMILY_COUNT;

struct Totals { double all, oils, tier[3]; };

class Book {
public:
    explicit Book(const std::string& folder) : dir(folder) {}
    ~Book() { json_decref(formulas); }

    bool load();              // false if a saved file exists but can't be read
    bool save();
    int  importFiles();       // adds every other .json in the folder; returns formulas added

    int     size() const { return (int)json_array_size(formulas); }
    json_t* at(int i) const { return json_array_get(formulas, i); }
    json_t* add();
    void    remove(int i) { json_array_remove(formulas, i); }

    static json_t* items(json_t* formula);          // the ingredient list
    static json_t* addItem(json_t* formula);
    static std::string text(json_t* o, const char* key);
    static double number(json_t* o, const char* key);
    static bool   flag(json_t* o, const char* key);
    static void   setText(json_t* o, const char* key, const std::string& v);
    static void   setNumber(json_t* o, const char* key, double v);
    static Totals totals(json_t* formula);

private:
    json_t* read(const std::string& path) const;    // formulas array or nullptr
    std::string file(const char* n) const { return dir + "/" + n; }
    std::string dir;
    json_t* formulas = json_array();
};
