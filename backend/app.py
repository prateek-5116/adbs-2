# app.py
from flask import Flask, request, jsonify
from flask_cors import CORS
import csv
import io
import itertools
import time

app = Flask(__name__)
CORS(app, supports_credentials=True)

# ---------------------------
# Utility: parse AUM CSV file
# ---------------------------
def parse_aum_csv_bytes(file_bytes):
    """
    Parse AUM CSV content (bytes) into a structured object:
    {
      "columns": [attr1, attr2, ...],
      "index": [site1, site2, ...],
      "data": [[0/1,..], ...]  # rows correspond to sites in index
    }
    Accepts formats:
    - Header either "Site,A,B,C,..." with site name in first column
      and rows like "S1,1,0,0,..."
    - Or attributes as columns and first column site names.
    """
    text = file_bytes.decode('utf-8', errors='replace')
    reader = csv.reader(io.StringIO(text))
    rows = [r for r in reader if any(cell.strip() for cell in r)]
    if not rows:
        raise ValueError("Empty CSV")

    header = [h.strip() for h in rows[0]]
    # If header[0] indicates site (like "Site" or empty), treat first column as site labels
    if len(header) >= 2:
        columns = header[1:]
        index = []
        data = []
        for r in rows[1:]:
            # pad row if short
            if len(r) < len(header):
                r = r + [''] * (len(header) - len(r))
            site = r[0].strip() or f"R{len(index)+1}"
            index.append(site)
            # convert remaining to int (0/1). Non-numeric -> 0
            rowvals = []
            for v in r[1:1+len(columns)]:
                try:
                    ival = int(float(v))
                except Exception:
                    ival = 0
                rowvals.append(1 if ival != 0 else 0)
            data.append(rowvals)
        # ensure data width matches columns
        for i in range(len(data)):
            if len(data[i]) < len(columns):
                data[i] += [0] * (len(columns) - len(data[i]))
            elif len(data[i]) > len(columns):
                data[i] = data[i][:len(columns)]
        return {"columns": columns, "index": index, "data": data}
    else:
        # Single column only - not valid for AUM
        raise ValueError("Invalid AUM CSV format: expected header row with attributes.")


# ---------------------------
# Utility: transpose table
# ---------------------------
def table_transpose(table_obj):
    # table_obj: {columns, index, data}
    columns = table_obj["columns"]
    index = table_obj["index"]
    data = table_obj["data"]
    # Build attributes x sites
    t_columns = index[:]  # site names become columns in transpose
    t_index = columns[:]  # attributes become index
    t_data = []
    for col_idx in range(len(columns)):
        row = []
        for site_row in data:
            row.append(site_row[col_idx])
        t_data.append(row)
    return {"columns": t_columns, "index": t_index, "data": t_data}


# ---------------------------
# Utility: compute dissimilarity matrix (Hamming or weighted)
# ---------------------------
def compute_dissimilarity_matrix_from_aum(aum_obj, weights_by_site=None):
    """
    aum_obj: {"columns": attributes, "index": sites, "data": rows per site}
    weights_by_site: dict mapping site -> weight (float). If None, use unit weight.
    Returns: {"attributes": [..], "matrix": [[...]]}
    matrix is attributes x attributes: matrix[i][j] numeric
    """
    attributes = aum_obj["columns"]
    sites = aum_obj["index"]
    data = aum_obj["data"]  # rows = sites, columns = attributes

    # Build attribute vectors: list of lists, each length = number of sites
    attr_vectors = []
    for a_idx in range(len(attributes)):
        vec = []
        for s_idx in range(len(sites)):
            # data[s_idx][a_idx] -> 0/1
            try:
                vec.append(int(data[s_idx][a_idx]))
            except Exception:
                vec.append(0)
        attr_vectors.append(vec)

    # prepare site weights in same order as aum_obj["index"]
    if weights_by_site:
        weights = []
        for s in sites:
            weights.append(float(weights_by_site.get(s, 0.0)))
    else:
        weights = [1.0] * len(sites)

    # compute matrix
    n = len(attributes)
    matrix = [[0.0] * n for _ in range(n)]
    for i in range(n):
        vi = attr_vectors[i]
        for j in range(n):
            if i == j:
                matrix[i][j] = 0.0
                continue
            vj = attr_vectors[j]
            # dissimilarity: sum over sites of |vi - vj| * weight
            ssum = 0.0
            for s_idx in range(len(sites)):
                if vi[s_idx] != vj[s_idx]:
                    ssum += weights[s_idx]
            matrix[i][j] = ssum
    return {"attributes": attributes, "matrix": matrix}


# ---------------------------
# Utility: find optimal medoids (evaluate all combinations)
# ---------------------------
def find_optimal_medoids(dissimilarity_obj, k):
    """
    dissimilarity_obj: {"attributes": [..], "matrix": [[...]]}
    Return:
      - optimal_medoids: list of medoid-sets (each is list of attribute names)
      - dc_value: numeric (sum of distances)
    Behavior: finds all combinations of size k with minimal DC.
    """
    attrs = dissimilarity_obj["attributes"]
    mat = dissimilarity_obj["matrix"]
    n = len(attrs)
    if k <= 0 or k > n:
        raise ValueError("k must be 1..number_of_attributes")

    best_dc = None
    best_sets = []

    # iterate combinations of indices
    for comb in itertools.combinations(range(n), k):
        # comb are medoid indices
        # assign each attribute i to nearest medoid in comb
        total = 0.0
        for i in range(n):
            # find min mat[i][m] across medoids
            minval = None
            for m in comb:
                val = mat[i][m]
                if minval is None or val < minval:
                    minval = val
            total += float(minval or 0.0)
        if best_dc is None or total < best_dc - 1e-12:
            best_dc = total
            best_sets = [[attrs[idx] for idx in comb]]
        elif abs(total - best_dc) <= 1e-12:
            best_sets.append([attrs[idx] for idx in comb])

    # best_dc might be integer or float
    return best_sets, best_dc


# ---------------------------
# Utility: parse frequency CSV text into site->weight mapping
# Accepts:
# - single-row CSV: header line = site names, second line = numeric weights
# - two-column CSV: "site,frequency" repeated
# Returns dict {siteName: float}
# ---------------------------
def parse_frequency_csv_text(text, sites_expected=None):
    if not text:
        return None
    reader = csv.reader(io.StringIO(text))
    rows = [r for r in reader if any(cell.strip() for cell in r)]
    if not rows:
        return None
    # Try single-row (header names then one numeric row)
    if len(rows) >= 2 and all(c.strip() for c in rows[0]) and len(rows[1]) == len(rows[0]):
        # check if row2 numeric
        ok = True
        freqs = []
        for v in rows[1]:
            try:
                freqs.append(float(v))
            except:
                ok = False
                break
        if ok:
            header = [c.strip() for c in rows[0]]
            mapping = {}
            for h, f in zip(header, freqs):
                mapping[h] = float(f)
            return mapping
    # Else try two-column list
    mapping = {}
    for r in rows:
        if len(r) >= 2:
            site = r[0].strip()
            try:
                f = float(r[1])
            except:
                # try to find numeric anywhere in row
                f = None
                for cell in r[1:]:
                    try:
                        f = float(cell)
                        break
                    except:
                        continue
                if f is None:
                    continue
            mapping[site] = float(f)
    if mapping:
        return mapping
    # fallback: try first row numeric values with sites_expected order
    if sites_expected and len(rows[0]) >= len(sites_expected):
        try:
            nums = [float(x) for x in rows[0][:len(sites_expected)]]
            return {s: nums[i] for i, s in enumerate(sites_expected)}
        except:
            return None
    return None


# ---------------------------
# API: upload-aum (POST multipart/form-data)
# ---------------------------
@app.route("/api/upload-aum", methods=["POST"])
def upload_aum():
    try:
        if "file" not in request.files:
            return jsonify({"error": "No file part"}), 400
        file = request.files["file"]
        content = file.read()
        aum_obj = parse_aum_csv_bytes(content)
        transpose = table_transpose(aum_obj)
        # return JSON objects (not strings)
        return jsonify({"aum": aum_obj, "transpose": transpose})
    except Exception as e:
        return jsonify({"error": "Failed to parse AUM CSV: " + str(e)}), 400


# ---------------------------
# API: run-kmedoid (POST JSON)
# ---------------------------
@app.route("/api/run-kmedoid", methods=["POST"])
def run_kmedoid():
    start_time = time.time()
    try:
        data = request.get_json(force=True)
        if not data or "aum" not in data or "k" not in data:
            return jsonify({"error": "Missing aum or k in payload"}), 400
        aum_obj = data["aum"]
        k = int(data["k"])
        freq_csv_text = data.get("frequency_csv", None)

        # Validate aum_obj minimal fields
        if not isinstance(aum_obj, dict) or "columns" not in aum_obj or "index" not in aum_obj or "data" not in aum_obj:
            return jsonify({"error": "Invalid aum object format"}), 400

        # PAPER dissimilarity (Hamming)
        paper_dissim = compute_dissimilarity_matrix_from_aum(aum_obj, weights_by_site=None)
        # find optimal medoids (paper)
        paper_opt_sets, paper_dc = find_optimal_medoids(paper_dissim, k)

        response = {
            "dissimilarity_matrix": paper_dissim,
            "optimal_medoids": paper_opt_sets,
            "dc": paper_dc,
        }

        # If frequency CSV provided and parseable, compute weighted dissimilarity
        weighted_dissim = None
        weighted_sets = None
        weighted_dc = None
        if freq_csv_text:
            # parse freq CSV
            site_weights = parse_frequency_csv_text(freq_csv_text, sites_expected=aum_obj.get("index", []))
            if site_weights:
                # Important: ensure mapping includes all sites from aum_obj
                # If site missing, assume 0 weight
                # Convert to float mapping
                weights_map = {s: float(site_weights.get(s, 0.0)) for s in aum_obj["index"]}
                weighted_dissim = compute_dissimilarity_matrix_from_aum(aum_obj, weights_by_site=weights_map)
                try:
                    weighted_sets, weighted_dc = find_optimal_medoids(weighted_dissim, k)
                except Exception as e:
                    weighted_sets = []
                    weighted_dc = None
            else:
                # couldn't parse frequency CSV; ignore weighted
                weighted_dissim = None

        if weighted_dissim:
            response["weighted_dissimilarity_matrix"] = weighted_dissim
            response["weighted_optimal_medoids"] = weighted_sets
            # round weighted dc to 2 decimals for convenience (frontend will toFixed anyway)
            response["weighted_dc"] = round(float(weighted_dc), 2) if weighted_dc is not None else None

        end_time = time.time()
        response["exec_time_s"] = round(end_time - start_time, 4)
        return jsonify(response)
    except Exception as e:
        return jsonify({"error": "Run failed: " + str(e)}), 500


# ---------------------------
# Health
# ---------------------------
@app.route("/api/health", methods=["GET"])
def health():
    return jsonify({"status": "ok"})


if __name__ == "__main__":
    # Run on 127.0.0.1:5000 by default
    app.run(host="0.0.0.0", port=5000, debug=True)
