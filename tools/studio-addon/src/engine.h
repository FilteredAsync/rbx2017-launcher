// Reads the open place: which objects exist, their names, classes and scripts.
// Only reads, on the main thread, and never trusts an address.
#pragma once

#include "common.h"

typedef quintptr Node; // an object of the place; 0: none

bool engineReady();              // the place can be read
Node placeRoot();                // game of the Explorer
Node rowNode(const QModelIndex& row); // what a row of the Explorer stands for
Node editorNode(QWidget* editor);     // the script in a ScriptTextEditor
QString nodeName(Node node);
QString nodeClass(Node node);
Node nodeParent(Node node);
QVector<Node> nodeChildren(Node node);
bool nodeSource(Node node, QString* source); // of a script
