// The formula book: every formula on this 3DS, kept as JSON on the SD card.
//
// The file uses the same format as the website's "Export All" and "Import Formulas".
// Each formula also carries a few private fields, which the website ignores:
//   _id       its Firestore document ID
//   _new      true until it has been uploaded for the first time
//   _pending  true while it has changes that aren't on the server yet
//   _rev      the server version these edits started from
//   _base     what that version looked like (used to describe the changes)
//   _edit     goes up with every edit, so a sync can tell if you typed during it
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
    ~Book() { json_decref(formulas); json_decref(deleted); }

    bool load();              // false if a saved file exists but can't be read
    bool save();
    int  importFiles();       // adds every other .json in the folder; returns formulas added
    void clear();             // forget everything (used when signing out)

    int     size() const { return (int)json_array_size(formulas); }
    json_t* at(int i) const { return json_array_get(formulas, i); }
    json_t* find(const std::string& id) const;
    json_t* add(bool accord);
    void    remove(json_t* formula);

    // Syncing. The job is a private copy, so it can run while the book is in use.
    json_t* makeJob(json_t* except) const;          // skips the formula that is open
    void    merge(json_t* result, json_t* open);
    int     pendingCount() const;
    std::string owner;                              // whose account these formulas belong to

    static void   touch(json_t* formula);           // call after every edit
    static json_t* items(json_t* formula);          // the ingredient list
    static json_t* addItem(json_t* formula);
    static std::string text(json_t* o, const char* key);
    static double number(json_t* o, const char* key);
    static bool   flag(json_t* o, const char* key);
    static void   setText(json_t* o, const char* key, const std::string& v);
    static void   setNumber(json_t* o, const char* key, double v);
    static void   setFlag(json_t* o, const char* key, bool v);
    static Totals totals(json_t* formula);
    static std::string newId();

private:
    json_t* read(const std::string& path, json_t** rootOut = nullptr) const;
    std::string file(const char* n) const { return dir + "/" + n; }
    std::string dir;
    json_t* formulas = json_array();
    json_t* deleted = json_array();                 // IDs still to be deleted on the server
};
