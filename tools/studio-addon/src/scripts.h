// What completion and checks share: the names of Roblox and the open place.
#pragma once

#include "common.h"
#include "engine.h"
#include "lua_types.h"

const lua::Names* scriptNames(); // nullptr: Studio's API list is not there
inline lua::Text luaText(const QString& text) { return text.toStdU16String(); }
inline QString qtText(const std::string& utf8) { return QString::fromUtf8(utf8.data(), int(utf8.size())); }

// The place as it is now; keeps what it has read, so one is made for each look.
class OpenPlace : public lua::Place {
public:
    Node root() override;
    std::string name(Node node) override;
    std::string kind(Node node) override;
    Node parent(Node node) override { return nodeParent(node); }
    std::vector<Node> children(Node node) override;
    bool source(Node node, lua::Text* text) override;
private:
    QHash<Node, std::string> names_, kinds_;
    QHash<Node, std::vector<Node>> children_;
    Node root_ = 0;
    bool asked_ = false;
};

QList<QPlainTextEdit*> scriptEditors(); // the open ones
