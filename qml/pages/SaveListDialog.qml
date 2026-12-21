import QtQuick 2.0
import Sailfish.Silica 1.0

// Save list: the items to buy go to a saved list under the name given here and leave the
// list, so a new one can be started (tomorrow's list put aside while Wednesday's is made).
// Collected items stay. The saved list is added back from Saved lists.
Dialog {
    id: dialog
    allowedOrientations: Orientation.All

    canAccept: nameField.text.replace(/\s/g, "").length > 0
    onAccepted: app.saveList(nameField.text)

    Column {
        width: parent.width

        DialogHeader {
            acceptText: qsTr("Save")
            cancelText: qsTr("Cancel")
        }

        TextField {
            id: nameField
            width: parent.width
            label: qsTr("Name of the list")
            placeholderText: qsTr("Name of the list, e.g. Wednesday")
            focus: true
            EnterKey.iconSource: "image://theme/icon-m-enter-accept"
            EnterKey.enabled: dialog.canAccept
            EnterKey.onClicked: dialog.accept()
        }

        Label {
            x: Theme.horizontalPageMargin
            width: parent.width - 2 * x
            wrapMode: Text.Wrap
            font.pixelSize: Theme.fontSizeSmall
            color: Theme.secondaryHighlightColor
            text: qsTr("The items to buy are put aside and the list is emptied for a new one. "
                       + "Add them back from Saved lists in the pull-down menu.")
        }
    }
}
