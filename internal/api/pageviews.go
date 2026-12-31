package api

import (
	"context"
	"net/url"
	"slices"
	"strconv"
	"time"
)

const (
	eventField   = "event_name"
	pageVisible  = "page.visible"
	pageLoad     = "page.load"
	pageClick    = "app.widget.click"
	pageLogLimit = 5000
)

var pageEvents = []string{pageVisible, pageLoad, pageClick}

type PageView struct {
	VisibleMs int64       `json:"visibleMs"`
	Load      *PageLoad   `json:"load,omitempty"`
	Clicks    []PageClick `json:"clicks"`
}

type PageLoad struct {
	FirstByteMs    int64 `json:"firstByteMs"`
	LargestPaintMs int64 `json:"largestPaintMs"`
	FinishedMs     int64 `json:"finishedMs"`
}

type PageClick struct {
	Time   time.Time `json:"time"`
	Name   string    `json:"name"`
	Target string    `json:"target"`
}

func (s *Server) addPageViews(ctx context.Context, requests []VisitRequest, visit Visit) error {
	pages := map[string]bool{}
	for _, r := range requests {
		if r.Page {
			pages[r.TraceID] = true
		}
	}
	if s.cfg.Backends.Logs == "" || len(pages) == 0 {
		return nil
	}
	ofPages := make([]string, len(s.cfg.Fields.TraceID))
	for i, f := range s.cfg.Fields.TraceID {
		ofPages[i] = inValues(f, pages)
	}
	events := map[string]bool{}
	for _, e := range pageEvents {
		events[e] = true
	}
	body, err := s.query(ctx, s.cfg.Backends.Logs, "/select/logsql/query", url.Values{
		"query":         {inValues(eventField, events)},
		"extra_filters": {eitherOf(ofPages)},
		"limit":         {strconv.Itoa(pageLogLimit)},
		"start":         {visit.Start.Add(-time.Minute).UTC().Format(time.RFC3339Nano)}, "end": {visit.End.Add(visitReach).UTC().Format(time.RFC3339Nano)},
	})
	if err != nil {
		return err
	}
	views := map[string]*PageView{}
	err = eachLine(body, func(f map[string]string) {
		id := firstField(f, s.cfg.Fields.TraceID)
		v := views[id]
		if v == nil {
			v = &PageView{Clicks: []PageClick{}}
			views[id] = v
		}
		number := func(field string) int64 {
			n, _ := strconv.ParseInt(f[field], 10, 64)
			return max(0, n)
		}
		switch f[eventField] {
		case pageVisible:
			v.VisibleMs += number("page.visible_ms")
		case pageLoad:
			v.Load = &PageLoad{number("page.load.first_byte_ms"), number("page.load.largest_paint_ms"), number("page.load.finished_ms")}
		case pageClick:
			at, _ := time.Parse(time.RFC3339Nano, f["_time"])
			v.Clicks = append(v.Clicks, PageClick{at, f["app.widget.name"], f["page.click.target"]})
		}
	})
	for i, r := range requests {
		if v := views[r.TraceID]; v != nil && r.Page {
			slices.SortStableFunc(v.Clicks, func(a, b PageClick) int { return a.Time.Compare(b.Time) })
			requests[i].View = v
		}
	}
	return err
}
