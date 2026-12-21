import QtQuick 2.0
import Sailfish.Silica 1.0

// The lists put aside with Save list, newest first. Tapping one adds its items back after the
// items to buy (the same item already to buy gets the quantities merged), the saved list
// is gone and the list page shows again; Delete removes it without adding anything.
Page {
    id: page
    allowedOrientations: Orientation.All

    SilicaListView {
        id: view
        anchors.fill: parent
        model: app.savedLists

        header: PageHeader { title: qsTr("Saved lists") }

        delegate: ListItem {
            id: row
            contentHeight: Theme.itemSizeLarge
            menu: ContextMenu {
                MenuItem {
                    text: qsTr("Add to the list")
                    onClicked: row.restore()
                }
                MenuItem {
                    text: qsTr("Delete")
                    onClicked: row.remorseDelete(function () { app.removeSavedList(modelData.id); })
                }
            }
            onClicked: restore()

            // Back to the list page, where the added items show.
            function restore() {
                app.restoreList(modelData.id);
                pageStack.pop();
            }

            Column {
                x: Theme.horizontalPageMargin
                width: parent.width - 2 * x
                anchors.verticalCenter: parent.verticalCenter

                Item {
                    width: parent.width
                    height: nameLabel.height
                    Label {
                        id: nameLabel
                        width: parent.width - countLabel.width - Theme.paddingMedium
                        truncationMode: TruncationMode.Fade
                        color: row.highlighted ? Theme.highlightColor : Theme.primaryColor
                        text: modelData.name
                    }
                    // The number of items, at the right as on the list page.
                    Label {
                        id: countLabel
                        anchors.right: parent.right
                        color: row.highlighted ? Theme.secondaryHighlightColor : Theme.secondaryColor
                        text: modelData.count
                    }
                }
                Label {
                    width: parent.width
                    truncationMode: TruncationMode.Fade
                    font.pixelSize: Theme.fontSizeExtraSmall
                    color: row.highlighted ? Theme.secondaryHighlightColor : Theme.secondaryColor
                    text: modelData.names.join(", ")
                }
            }
        }

        ViewPlaceholder {
            enabled: view.count === 0
            text: qsTr("No saved lists")
        }

        VerticalScrollDecorator { }
    }
}
