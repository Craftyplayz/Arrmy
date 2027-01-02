-- Every search kept its whole list of releases in the Request's log. Only the latest list of each search stays; the older steps keep their counts.
UPDATE request_steps SET detail = json_remove(detail, '$.releases')
WHERE kind = 'search' AND json_type(detail, '$.releases') IS NOT NULL
  AND id < (SELECT max(s.id) FROM request_steps s WHERE s.request_id = request_steps.request_id AND s.kind = 'search' AND s.label = request_steps.label AND json_type(s.detail, '$.releases') IS NOT NULL);
