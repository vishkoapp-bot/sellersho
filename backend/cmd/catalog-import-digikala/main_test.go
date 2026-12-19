package main

import "testing"

func TestImportOptionsDefaultToCentralPublication(t *testing.T) {
	if !defaultPublishCentral {
		t.Fatal("reviewed imports must default to the central catalogue")
	}
	if got := importOptions(defaultPublishCentral, false); !got.PublishFromCentralCatalog {
		t.Fatal("default import options did not publish from the central catalogue")
	}
	if got := importOptions(false, false); got.PublishFromCentralCatalog {
		t.Fatal("explicitly disabled central publication was ignored")
	}
	if got := importOptions(true, true); got.PublishFromCentralCatalog {
		t.Fatal("explicit draft mode must not publish a catalogue item")
	}
}
